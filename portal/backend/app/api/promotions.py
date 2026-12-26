"""Promote a verified development digest without rebuilding or copying production settings."""

import asyncio
import re
from types import SimpleNamespace

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from ..auth import Principal
from ..catalog import ProjectId
from ..integrations import gitops, registry, service_runtime
from ..services import service_operations as operations
from . import releases, services
from .dependencies import Context
from .service_settings import original


class Production(services.Resources):
    exposure: services.Exposure = "internal"
    readiness_path: services.ReadinessPath = "/"


class Promotion(BaseModel):
    runtime: service_runtime.Runtime | None = None
    model_config = ConfigDict(extra="forbid")
    head: str = Field(pattern=f"^{releases.SHA}$")
    uid: str = Field(min_length=1, max_length=128)
    digest: str = Field(pattern=f"^{releases.DIGEST}$")
    production_uid: str | None = Field(max_length=128)
    resources: Production | None = None
    confirmation: str


def paths(project, name, env):
    root = f"apps/{project}/{name}"
    folder = "development" if env == "dev" else "production"
    return [
        f"{root}/overlays/{folder}/kustomization.yaml",
        f"{services.MANAGED}/{project}-{name}-{env}.yaml",
        *(f"{root}/base/{item}.yaml" for item in ("kustomization", "deployment", "service")),
    ]


def verified(settings, project, spec, uid):
    # Reuse the same generation, image, replica and pod checks as rollout completion.
    _, result = operations.observe(
        settings,
        dict(
            project=project,
            environment="dev",
            service=spec.name,
            action="promote",
            revision=None,
            target={
                "uid": uid,
                **spec.model_dump(include={"digest", "repository", "cpu", "memory", "replicas"}),
            },
        ),
    )
    if result is not True:
        raise HTTPException(409, "Wait for the reviewed development image and all pods to be healthy.")


async def plan(ctx, user, project, name, request=None):
    releases.authorize(ctx, user, project, "prod")
    if not re.fullmatch(r"[a-z](?:[a-z0-9-]*[a-z0-9])?", name) or len(f"{project}-{name}-prod") > 63:
        raise HTTPException(422, "Invalid production service name.")
    s = ctx.settings
    dev = paths(project, name, "dev")
    prod = paths(project, name, "prod")
    async with releases.upstream():
        async with gitops.writer(
            s.gitops_repository,
            s.gitops_write_token,
            s.gitops_web_url if s.gitops_provider == "gitlab" else None,
        ) as writer:
            head, files = await writer.read(
                dev + prod[:2] + [f"{services.MANAGED}/{project}-dev-apps.yaml"]
            )
        source = original(files, project, "dev", name, dev[0], s.gitops_web_url)
        _, uid, _, _, row = await asyncio.to_thread(releases.snapshot, s, project, "dev", name)
        if not row["managed"] or row["busy"] or row["sync"] != "Synced" or row["health"] != "Healthy":
            raise HTTPException(409, "Wait for a healthy, synced Portal development service.")
        await asyncio.to_thread(verified, s, project, source, uid)
        initial = True
        existing = None
        prod_uid = None
        if files[prod[0]] is not None or files[prod[1]] is not None:
            existing = original(files, project, "prod", name, prod[0], s.gitops_web_url)
            if (existing.repository, existing.source, existing.port) != (
                source.repository,
                source.source,
                source.port,
            ):
                raise HTTPException(409, "Production registration differs. Review shared service settings.")
            _, prod_uid, _, _, live = await asyncio.to_thread(releases.snapshot, s, project, "prod", name)
            if not live["managed"] or live["busy"]:
                raise HTTPException(409, "Check production ownership and sync status.")
            initial = live["initial"]
            if not initial and (live["sync"] != "Synced" or live["health"] != "Healthy"):
                raise HTTPException(409, "Check the current production rollout before promoting.")
        app = f"{project}-{name}-prod"
        if not request:
            return dict(
                head=head,
                uid=uid,
                production_uid=prod_uid,
                application=app,
                repository=source.repository,
                port=source.port,
                source=source.source,
                digest=source.digest,
                current=existing.digest if existing else None,
                initial=initial,
                resources=Production(
                    exposure=existing.exposure if existing else "internal",
                    **(existing or source).model_dump(
                        include={"cpu", "memory", "replicas", "readiness_path"}
                    ),
                ).model_copy(update={} if existing else {"replicas": 2}),
            )
        if (request.head, request.uid, request.production_uid, request.digest, request.confirmation) != (
            head,
            uid,
            prod_uid,
            source.digest,
            app,
        ):
            raise gitops.conflict()

        async def verify(current):
            if current != head:
                raise gitops.conflict()
            await asyncio.to_thread(verified, s, project, source, uid)

        target = dict(repository=source.repository, digest=source.digest)
        if existing:
            if request.resources or request.runtime:
                raise HTTPException(409, "Use Settings to change production resources.")
            target.update(
                uid=prod_uid,
                previous=existing.digest,
                **existing.model_dump(include={"cpu", "memory", "replicas"}),
            )
            change = releases.Change(
                head=head,
                uid=prod_uid,
                current=existing.digest,
                target=source.digest,
                action="deploy",
                confirmation=app,
            )

            async def submit():
                return await releases.release(ctx, user, project, "prod", name, change, verify=verify)
        else:
            if not request.resources:
                raise HTTPException(422, "Review initial production settings.")
            spec = source.model_copy(
                update={
                    **request.resources.model_dump(),
                    "confirmation": app,
                    "runtime": request.runtime or service_runtime.Runtime(),
                }
            )
            target.update(first=True, admin=user.admin, **request.resources.model_dump())

            async def submit():
                return await services.register(ctx, user, project, "prod", spec, verify=verify)

        return await operations.track(ctx, user, project, "prod", name, "promote", target, submit)


def router(ctx: Context):
    api = APIRouter(prefix="/projects/{project}/promotions/{name}")
    Viewer = ctx.viewer

    @api.get("")
    async def preview(project: ProjectId, name: str, user: Viewer):
        return await plan(ctx, user, project, name)

    @api.post("")
    async def promote(project: ProjectId, name: str, user: Viewer, request: Request, change: Promotion):
        if not ctx.auth.origin or request.headers.get("origin") != ctx.auth.origin:
            raise HTTPException(403, "Invalid request origin.")
        return await plan(ctx, user, project, name, change)

    return api


async def first_sync(conn, settings, job):
    """Resume one confirmed first promotion after the parent creates the child Application."""
    project, name, target = job["project"], job["service"], job["target"]
    try:
        app, uid, _, _, row = await asyncio.to_thread(releases.snapshot, settings, project, "prod", name)
    except HTTPException as exc:
        if exc.status == 404:
            return
        raise
    if not row["managed"]:
        raise HTTPException(409, "Check production registration ownership.")
    if not row["revision"] or row["sync"] == "Unknown" or row["health"] == "Unknown":
        return
    if row["busy"] or not row["initial"]:
        raise HTTPException(409, "Production changed. Review the deployment before retrying.")
    if row["revision"] != job["revision"]:
        raise HTTPException(
            409, "GitOps advanced during registration. Review the first deployment in Deploy."
        )
    principal = Principal(
        id=job["actor"], name=job["username"], admin=target.get("admin", False), roles={project: "owner"}
    )
    try:
        await releases.guard(conn, SimpleNamespace(issuer=job["issuer"]), principal, project)
    except HTTPException as exc:
        if exc.detail == releases.BUSY:
            return
        raise
    ns = project + "-prod"
    resources = Production(**{k: target[k] for k in ("cpu", "memory", "replicas", "readiness_path")})
    await asyncio.to_thread(releases.production_capacity, settings, ns, name, resources)
    scope = ns + "-apps"
    await registry.verify(settings, ns, target["repository"], None, target["digest"])
    await releases.sync(settings, app, scope, expected_uid=uid)
    image = target["repository"] + "@" + target["digest"]
    await releases.sync(settings, app, scope, job["revision"])
    await conn.execute(
        """INSERT INTO portal_releases
        (issuer,application,application_uid,actor,username,previous_image,target_image,revision,action,submitted)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,'deploy',true)""",
        (job["issuer"], app, uid, job["actor"], job["username"], image, image, job["revision"]),
    )
    await conn.execute(
        """UPDATE service_operations SET target=(target-'first'-'admin') ||
          jsonb_build_object('uid',%s::text) WHERE id=%s""",
        (uid, job["id"]),
    )
    await operations.record(
        conn, job["id"], "compare", "Registration verified. First production sync submitted."
    )
