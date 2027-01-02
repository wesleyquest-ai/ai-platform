"""Manual digest promotion of registered single-image Kustomize services."""

import asyncio
import re
import subprocess
from contextlib import AsyncExitStack, asynccontextmanager
from typing import Literal

import httpx
import yaml
from fastapi import APIRouter, HTTPException, Request
from kubernetes.client.exceptions import ApiException
from kubernetes.config import ConfigException
from pydantic import BaseModel, ConfigDict, Field
from urllib3.exceptions import HTTPError

from ..catalog import ProjectId
from ..cluster_config import PORTAL_MANIFEST
from ..integrations import deployments, gitops, registry
from ..services.service_operations import track
from .dependencies import Context
from .rollout import desired_resources, production_capacity

DIGEST = r"sha256:[a-f0-9]{64}"
SHA = r"[a-f0-9]{40}"
BUSY = "Another deployment is in progress. Refresh before trying again."


class Change(BaseModel):
    model_config = ConfigDict(extra="forbid")
    head: str = Field(pattern=f"^{SHA}$")
    uid: str = Field(min_length=1, max_length=128)
    current: str = Field(pattern=f"^{DIGEST}$")
    target: str = Field(pattern=f"^{DIGEST}$")
    action: Literal["deploy", "rollback", "retry"]
    confirmation: str = ""
    tag: str | None = Field(None, pattern=f"^{registry.TAG}$")


def authorize(ctx, user, project, env):
    if not user or not user.can_read(project):
        raise HTTPException(403, "Project access required.")
    if env not in ("dev", "prod"):
        raise HTTPException(400, "Invalid environment.")
    if not user.admin and user.roles.get(project) not in (
        {"owner"} if env == "prod" else {"developer", "owner"}
    ):
        raise HTTPException(403, "Deployment permission required.")
    target = ctx.definitions().get(project)
    if not target or (env == "prod" and not target.production):
        raise HTTPException(404, "Environment not configured.")
    s = ctx.settings
    if not (ctx.auth.memberships and s.gitops_repository and s.gitops_write_token and s.projects_file):
        raise HTTPException(503, "Deployment writes are not configured.")


def snapshot(settings, project, env, name):
    appname = f"{project}-{name}-{env}"
    with deployments._core_api(settings.kubernetes_mode, settings.kubeconfig) as api:
        for app in deployments.applications(api):
            if app["metadata"]["name"] != appname:
                continue
            row = deployments.service(app, {project}, settings.gitops_web_url)
            spec = app["spec"]
            if (
                not row
                or row["service"] != name
                or row["environment"] != env
                or spec["source"].get("targetRevision") != "main"
                or spec["source"].get("kustomize")
                or spec["source"].get("plugin")
            ):
                break
            automated = (spec.get("syncPolicy") or {}).get("automated")
            auto = automated is not None and automated.get("enabled", True)
            if env == "prod" and auto:
                raise HTTPException(409, "Disable automatic production sync first.")
            if app["metadata"].get("deletionTimestamp"):
                raise HTTPException(409, "Application deletion in progress.")
            row["initial"] = (
                env == "prod"
                and row["sync"] == "OutOfSync"
                and row["health"] == "Missing"
                and not row["history"]
                and (app["metadata"].get("annotations") or {}).get(deployments.PREFIX + "registered-by")
                == "portal"
            )
            row["busy"] = bool(app.get("operation")) or row["operation"] in ("Running", "Terminating")
            return (
                appname,
                app["metadata"]["uid"],
                spec["source"]["path"] + "/kustomization.yaml",
                auto,
                row,
            )
    raise HTTPException(404, "No matching registered service.")


def overlay(text, namespace, name):
    try:
        doc = yaml.safe_load(text or "")
        (image,) = doc["images"]
        if (
            doc.get("kind") != "Kustomization"
            or doc.get("namespace") != namespace
            or image.get("name") != name
            or "newTag" in image
            or not re.fullmatch(r"[a-z0-9._:/-]+", image["newName"])
            or not re.fullmatch(DIGEST, image["digest"])
            or text.count(image["digest"]) != 1
        ):
            raise ValueError
        return image["newName"], image["digest"]
    except (yaml.YAMLError, KeyError, TypeError, ValueError, AttributeError) as exc:
        raise HTTPException(
            409, "A single pinned service image in the environment overlay is required."
        ) from exc


def local_layout(text, base):
    """Only relax revision equality for the self-contained service template."""
    try:
        overlay_doc = yaml.safe_load(text)
        base_doc = yaml.safe_load(base or "")
        common = {"apiVersion", "kind", "resources", "labels"}
        return (
            isinstance(base_doc, dict)
            and base_doc.get("kind") == "Kustomization"
            and set(base_doc) <= common
            and base_doc.get("resources") == ["deployment.yaml", "service.yaml"]
            and set(overlay_doc) <= common | {"namespace", "images", "replicas", "patches"}
            and all(
                isinstance(p, dict) and set(p) == {"patch"} and isinstance(p["patch"], str)
                for p in overlay_doc.get("patches") or []
            )
            and overlay_doc.get("resources") == ["../../base"]
        )
    except yaml.YAMLError:
        return False


def release_inputs(files, service):
    # Allow changes only inside other applications. Keep shared files, policies
    # and the whole target (including base and both overlays) in the comparison.
    inputs = {}
    for path, entry in files.items():
        other_app = path == PORTAL_MANIFEST or re.match(
            r"apps/project-[a-z0-9-]+/[a-z][a-z0-9-]*/(?:base|overlays)/", path
        )
        if path.startswith(service + "/") or not other_app:
            inputs[path] = entry
    return inputs


@asynccontextmanager
async def upstream():
    try:
        yield
    except HTTPException:
        raise
    except (
        ApiException,
        ConfigException,
        HTTPError,
        httpx.HTTPError,
        OSError,
        ValueError,
        KeyError,
        subprocess.SubprocessError,
    ) as exc:
        raise HTTPException(503, "GitOps unavailable. Check main before retrying.") from exc


async def sync(settings, app, scope, revision=None, *, expected_uid=None):
    url = settings.argocd_url
    if not (
        url
        and url.scheme == "https"
        and not url.username
        and not url.password
        and not url.query
        and not url.fragment
        and settings.argocd_token
    ):
        raise HTTPException(503, "Manual sync is not configured. Contact a platform administrator.")
    endpoint = str(url).rstrip("/") + "/api/v1/applications/" + app
    headers = {"Authorization": "Bearer " + settings.argocd_token.get_secret_value()}
    async with httpx.AsyncClient(
        headers=headers, verify=gitops.github_tls(), timeout=12, trust_env=False
    ) as client:
        if revision is None:
            result = await client.get(endpoint, params={"project": scope})
        else:
            result = await client.post(
                endpoint + "/sync", json={"revision": revision, "prune": False, "project": scope}
            )
        result.raise_for_status()
        if expected_uid and result.json()["metadata"]["uid"] != expected_uid:
            raise HTTPException(409, "Argo CD application changed. Refresh before deploying.")


async def guard(conn, auth, user, project, *, automation=False):
    lock = await conn.execute(
        "SELECT pg_try_advisory_xact_lock(hashtextextended(%s,0)) AS held", (project,)
    )
    if not (await lock.fetchone())["held"]:
        raise HTTPException(409, BUSY)
    if not user.admin and not automation:
        role = await conn.execute(
            "SELECT role FROM project_members WHERE issuer=%s AND subject=%s AND project=%s",
            (auth.issuer, user.id, project),
        )
        if (await role.fetchone() or {}).get("role") != user.roles.get(project):
            raise HTTPException(403, "Project membership changed.")
    deleting = await conn.execute(
        "SELECT 1 FROM project_deletions WHERE issuer=%s AND project=%s AND phase<>'done'",
        (auth.issuer, project),
    )
    if await deleting.fetchone():
        raise HTTPException(409, "Project deletion in progress.")


def automatic_target_ready(row):
    # Degraded workloads can recover through a new digest once GitOps has settled.
    return (
        not row["busy"]
        and row["sync"] == "Synced"
        and row["health"] in ("Healthy", "Degraded")
        and row.get("operation") not in ("Failed", "Error", "Running", "Terminating")
        and not any(
            c in ("ComparisonError", "InvalidSpecError", "SyncError") for c in row.get("conditions", [])
        )
    )


def valid_name(project, env, name):
    return re.fullmatch(r"[a-z](?:[a-z0-9-]*[a-z0-9])?", name) and len(f"{project}-{name}-{env}") <= 63


async def release_history(conn, issuer, uid):
    history = await conn.execute(
        """SELECT id,username,requested_at,previous_image,target_image,revision,action,submitted
      FROM portal_releases WHERE issuer=%s AND application_uid=%s ORDER BY id DESC LIMIT 20""",
        (issuer, uid),
    )
    return await history.fetchall()


async def lock_release(conn, auth, user, project, env, name, change, automation):
    if automation is None:
        await guard(conn, auth, user, project)
    else:
        await guard(conn, auth, user, project, automation=True)
        active = await (
            await conn.execute(
                """SELECT 1 FROM development_delivery
         WHERE issuer=%s AND project=%s AND service=%s AND generation=%s AND uid=%s
         AND repository=%s AND tag=%s AND observed=%s FOR UPDATE""",
                (
                    auth.issuer,
                    project,
                    name,
                    automation["generation"],
                    change.uid,
                    automation["repository"],
                    change.tag,
                    automation["observed"],
                ),
            )
        ).fetchone()
        if not active or env != "dev" or change.action != "deploy":
            raise HTTPException(409, "Automatic delivery changed.")


async def release(ctx, user, project, env, name, change=None, *, verify=None, automation=None):
    authorize(ctx, user, project, env)
    s = ctx.settings
    auth = ctx.auth
    if not valid_name(project, env, name):
        raise HTTPException(400, "Invalid service.")
    async with upstream(), AsyncExitStack() as transaction:
        # Writes keep the project lock through the CAS and receipt. Reads release
        # the pooled connection before any Git history comparisons.
        if change:
            conn = await transaction.enter_async_context(auth.memberships.pool.connection())
            await lock_release(conn, auth, user, project, env, name, change, automation)
        app, uid, path, auto, row = await asyncio.to_thread(snapshot, s, project, env, name)
        if change and row["busy"]:
            raise HTTPException(409, BUSY)
        scope = f"{project}-{env}-apps"
        if change:
            records = await release_history(conn, auth.issuer, uid)
        else:
            async with auth.memberships.pool.connection() as reader:
                records = await release_history(reader, auth.issuer, uid)
        async with gitops.writer(
            s.gitops_repository,
            s.gitops_write_token,
            s.gitops_web_url if s.gitops_provider == "gitlab" else None,
        ) as writer:
            service = f"apps/{project}/{name}"
            base = service + "/base/kustomization.yaml"
            head, files = await writer.read([path, base])
            text = files[path]
            repo, current = overlay(text, f"{project}-{env}", name)
            if automation is not None and (
                not auto
                or not row["managed"]
                or not automatic_target_ready(row)
                or repo != automation["repository"]
            ):
                raise HTTPException(409, "Automatic delivery target changed.")
            current_image = repo + "@" + current
            compared = {head: True}
            inputs = None

            async def matches(revision):
                nonlocal inputs
                if not revision or not re.fullmatch(SHA, revision):
                    return False
                if revision not in compared:
                    if not local_layout(text, files.get(base)):
                        return False
                    if inputs is None:
                        current_files = await writer.tree_files(head)
                        if any(
                            current_files.get(file, (None,))[0] != "100644"
                            for file in (
                                service + "/base/deployment.yaml",
                                service + "/base/service.yaml",
                                base,
                                path,
                            )
                        ):
                            return False
                        inputs = release_inputs(current_files, service)
                    compared[revision] = inputs == release_inputs(
                        await writer.tree_files(revision), service
                    )
                return compared[revision]

            last = records[0] if records else None
            initial = not records and row.get("initial", False)
            retry = bool(
                not auto
                and last
                and last["target_image"] == current_image
                and (not last["submitted"] or row["operation"] in ("Failed", "Error"))
                and row["sync"] != "Synced"
                and not row["busy"]
                and await matches(last["revision"])
            )
            if not change:
                return dict(
                    head=head,
                    uid=uid,
                    repository=repo,
                    current=current,
                    history=records,
                    initial=initial,
                    busy=row["busy"],
                    retry=retry,
                    configured=auto or bool(s.argocd_url and s.argocd_token),
                )
            if change.uid != uid or change.current != current or not await matches(change.head):
                raise gitops.conflict()
            if env == "prod" and change.confirmation != app:
                raise HTTPException(400, "Confirm the production application name.")
            extra = await verify(head) if verify else None
            if env == "prod":
                await asyncio.to_thread(
                    production_capacity, s, f"{project}-prod", name, desired_resources(text)
                )
            await registry.verify(s, f"{project}-{env}", repo, change.tag, change.target)
            target = repo + "@" + change.target
            if initial and change.action == "deploy" and target == current_image:
                if row["revision"] != head and not await matches(row["revision"]):
                    raise gitops.conflict()
                await sync(s, app, scope, expected_uid=uid)
                revision = head
            elif change.action == "retry":
                if not retry or target != current_image:
                    raise HTTPException(409, "Inspect the recorded revision in Argo CD before syncing.")
                revision = last["revision"]
                await sync(s, app, scope, expected_uid=uid)
            else:
                if target == current_image:
                    raise HTTPException(409, "This digest is already selected.")
                if not await matches(row["revision"]):
                    raise HTTPException(
                        409,
                        "Check deployment files and refresh the application in Argo CD.",
                    )
                if row["sync"] != "Synced" or (
                    row["health"] == "Progressing" and change.action != "rollback"
                ):
                    raise HTTPException(
                        409, "Resolve pending changes first, or roll back a synced rollout."
                    )
                if change.action == "rollback" and target not in {r["previous_image"] for r in records}:
                    raise HTTPException(409, "Choose a previous image from this service history.")
                if not auto:
                    try:
                        await sync(s, app, scope, expected_uid=uid)
                    except httpx.HTTPError as exc:
                        raise HTTPException(
                            503, "Check Argo CD access. No image change submitted."
                        ) from exc
                receipt = await writer.write(
                    head,
                    {path: text.replace(current, change.target), **(extra or {})},
                    f"{change.action} {app}",
                    f"Portal actor: {user.id}\nFrom: {current_image}\nTo: {target}",
                )
                revision = receipt["commit"]
            if change.action != "retry":
                result = await conn.execute(
                    """INSERT INTO portal_releases
                    (issuer,application,application_uid,actor,username,previous_image,target_image,revision,action)
                    VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
                    (
                        auth.issuer,
                        app,
                        uid,
                        user.id,
                        user.name,
                        current_image,
                        target,
                        revision,
                        change.action,
                    ),
                )
                event_id = (await result.fetchone())["id"]
            submitted = auto
            if not auto:
                try:
                    await sync(s, app, scope, revision)
                    submitted = True
                except (httpx.HTTPError, OSError):
                    submitted = False
            if change.action == "retry":
                await conn.execute(
                    """INSERT INTO portal_releases
                    (issuer,application,application_uid,actor,username,previous_image,target_image,
                     revision,action,submitted)
                    VALUES (%s,%s,%s,%s,%s,%s,%s,%s,'retry',%s)""",
                    (
                        auth.issuer,
                        app,
                        uid,
                        user.id,
                        user.name,
                        last["previous_image"],
                        target,
                        revision,
                        submitted,
                    ),
                )
            elif submitted:
                await conn.execute("UPDATE portal_releases SET submitted=true WHERE id=%s", (event_id,))
            if env == "dev" and change.action == "rollback":
                await conn.execute(
                    "DELETE FROM development_delivery WHERE issuer=%s AND uid=%s", (auth.issuer, uid)
                )
            return {"revision": revision, "submitted": submitted}


def router(ctx: Context):
    api = APIRouter(prefix="/projects/{project}/releases/{env}/{name}")
    Viewer = ctx.viewer

    @api.get("")
    async def plan(project: ProjectId, env: Literal["dev", "prod"], name: str, user: Viewer):
        return await release(ctx, user, project, env, name)

    @api.post("")
    async def submit(
        project: ProjectId,
        env: Literal["dev", "prod"],
        name: str,
        user: Viewer,
        request: Request,
        change: Change,
    ):
        if not ctx.auth.origin or request.headers.get("origin") != ctx.auth.origin:
            raise HTTPException(403, "Invalid request origin.")
        authorize(ctx, user, project, env)
        return await track(
            ctx,
            user,
            project,
            env,
            name,
            change.action,
            dict(uid=change.uid, digest=change.target, previous=change.current),
            lambda: release(ctx, user, project, env, name, change),
        )

    return api
