"""Change only the generated files of one Portal registration."""

import asyncio
import re
from typing import Literal

import httpx
import yaml
from fastapi import APIRouter, HTTPException, Request
from kubernetes import client
from pydantic import BaseModel, ConfigDict, Field

from ..catalog import ProjectId
from ..integrations import deployments, gitops, registry, service_runtime
from ..integrations.kubernetes import _TIMEOUT, _core_api
from ..integrations.workspaces import SERVICE_ACCESS
from ..services.service_operations import track
from . import releases
from .dependencies import Context
from .rollout import capacity, current_quota
from .services import MANAGED, Environment, Exposure, ReadinessPath, Resources, Service, manifests


class Edit(BaseModel):
    model_config = ConfigDict(extra="forbid")
    runtime: service_runtime.Runtime | None = None
    action: Literal["configure", "delete"]
    uid: str = Field(min_length=1, max_length=128)
    head: str = Field(pattern=f"^{releases.SHA}$")
    exposure: Exposure | None = None
    resources: Resources | None = None
    readiness_path: ReadinessPath | None = None
    confirmation: str = ""


def inspect_live(settings, app, uid, project, env, name):
    with _core_api(settings.kubernetes_mode, settings.kubeconfig) as api:
        argo = client.CustomObjectsApi(api.api_client)

        def application(key):
            return argo.get_namespaced_custom_object(
                "argoproj.io", "v1alpha1", "argocd", "applications", key, _request_timeout=_TIMEOUT
            )

        parent = application("onprem-services")
        source = parent["spec"]["source"]
        policy = parent["spec"].get("syncPolicy", {}).get("automated") or {}
        child = application(app)
        meta = child["metadata"]
        track = meta.get("annotations", {}).get("argocd.argoproj.io/tracking-id")
        if (
            meta["uid"] != uid
            or track != f"onprem-services:argoproj.io/Application:argocd/{app}"
            or "resources-finalizer.argocd.argoproj.io" not in meta.get("finalizers", [])
            or child.get("operation")
            or meta.get("deletionTimestamp")
            or parent["metadata"].get("deletionTimestamp")
            or source.get("path") != MANAGED
            or source.get("targetRevision") != "main"
            or source["repoURL"].removesuffix(".git") != settings.gitops_web_url
            or parent["spec"]["project"] != "onprem-project-policies"
        ):
            raise HTTPException(409, "Check Argo CD ownership before changing this service.")
        ns = f"{project}-{env}"
        for item in child.get("status", {}).get("resources", []):
            if (
                item.get("namespace") != ns
                or item.get("name") != name
                or (item.get("group", ""), item.get("kind"))
                not in {("apps", "Deployment"), ("", "Service")}
            ):
                raise HTTPException(409, "Review unexpected resources in Argo CD.")
        prune = bool(
            policy.get("prune")
            and policy.get("allowEmpty")
            and policy.get("enabled") is not False
            and parent.get("status", {}).get("sync", {}).get("status") == "Synced"
        )
        return prune, current_quota(api, ns)


def pod_spec(text):
    patch = yaml.safe_load(yaml.safe_load(text)["patches"][0]["patch"])
    return patch["spec"]["template"]["spec"]


def environment(text):
    return pod_spec(text)["containers"][0].get("env", [])


def original(files, project, env, name, path, url):
    try:
        app = yaml.safe_load(files[f"{MANAGED}/{project}-{name}-{env}.yaml"])
        doc = yaml.safe_load(files[path])
        patch = yaml.safe_load(doc["patches"][0]["patch"])
        container = patch["spec"]["template"]["spec"]["containers"][0]
        amounts = container["resources"]["requests"]
        port = yaml.safe_load(files[f"apps/{project}/{name}/base/service.yaml"])["spec"]["ports"][0]["port"]
        labels = patch["spec"]["template"].get("metadata", {}).get("labels", {})
        entries = container.get("env", [])
        service_runtime.describe(name, entries)
        spec = Service(
            exposure=labels.get(deployments.ACCESS, "internal"),
            name=name,
            readiness_path=container.get("readinessProbe", {}).get("httpGet", {}).get("path", "/"),
            repository=doc["images"][0]["newName"],
            digest=doc["images"][0]["digest"],
            source=app["metadata"]["annotations"].get(deployments.PREFIX + "source"),
            port=port,
            replicas=doc["replicas"][0]["count"],
            cpu=int(amounts["cpu"].removesuffix("m")),
            memory=int(amounts["memory"].removesuffix("Mi")),
        )
        # Keep pre-access development overlays editable without opting them in on resize.
        expected = manifests(
            project,
            env,
            spec,
            url,
            workspace_access=SERVICE_ACCESS in labels,
            rolling="strategy" in patch["spec"],
            spread="topologySpreadConstraints" in patch["spec"]["template"]["spec"],
            entries=entries,
        )
        if any(files.get(key) != value for key, value in expected.items()):
            raise ValueError
        return spec
    except (ValueError, TypeError, KeyError, AttributeError, IndexError, yaml.YAMLError) as exc:
        raise HTTPException(409, "Only unmodified Portal service templates can be managed here.") from exc


def removal(tree, project, env, name, path):
    root = f"apps/{project}/{name}/"
    registration = f"{MANAGED}/{project}-{name}-{env}.yaml"
    remove = {registration, path}
    base = {root + "base/" + f for f in ("deployment.yaml", "service.yaml", "kustomization.yaml")}
    sibling = "prod" if env == "dev" else "dev"
    other = root + "overlays/" + ("production" if env == "dev" else "development") + "/kustomization.yaml"
    paths = {p for p in tree if p.startswith(root)}
    if paths - base - {path, other}:
        raise HTTPException(409, "Unexpected service files. Review GitOps before deletion.")
    if other not in tree and f"{MANAGED}/{project}-{name}-{sibling}.yaml" not in tree:
        remove.update(base)
    if env == "dev" and not any(
        p != registration and p.startswith(f"{MANAGED}/{project}-") and p.endswith("-dev.yaml")
        for p in tree
    ):
        remove.add(f"{MANAGED}/{project}-dev-apps.yaml")
    return {p: None for p in sorted(remove)}


async def manage(ctx, user, project, env, name, edit=None):
    releases.authorize(ctx, user, project, env)
    if not user.admin and user.roles.get(project) != "owner":
        raise HTTPException(403, "Project owner required.")
    if not re.fullmatch(r"[a-z](?:[a-z0-9-]*[a-z0-9])?", name) or len(f"{project}-{name}-{env}") > 63:
        raise HTTPException(422, "Invalid service.")
    s = ctx.settings
    auth = ctx.auth
    ns = f"{project}-{env}"
    async with releases.upstream(), auth.memberships.pool.connection() as conn:
        if edit:
            await releases.guard(conn, auth, user, project)
        app, uid, path, auto, row = await asyncio.to_thread(releases.snapshot, s, project, env, name)
        if not row.get("managed"):
            raise HTTPException(403, "Only Portal registrations can be managed here.")
        if row["busy"] or row["health"] == "Progressing":
            raise HTTPException(409, releases.BUSY)
        if edit and (
            edit.uid != uid or ((env == "prod" or edit.action == "delete") and edit.confirmation != app)
        ):
            raise HTTPException(409, "Refresh and confirm the target application.")
        root = f"apps/{project}/{name}"
        paths = [
            path,
            f"{MANAGED}/{app}.yaml",
            *(f"{root}/base/{f}.yaml" for f in ("deployment", "service", "kustomization")),
        ]
        if env == "dev":
            paths.append(f"{MANAGED}/{ns}-apps.yaml")
        async with gitops.writer(
            s.gitops_repository,
            s.gitops_write_token,
            s.gitops_web_url if s.gitops_provider == "gitlab" else None,
        ) as writer:
            head, files = await writer.read(paths)
            original_spec = original(files, project, env, name, path, s.gitops_web_url)
            tree = await writer.tree_files(head)
            if f"projects/deleting/{project}.json" in tree:
                raise gitops.conflict()
            prune, quota = await asyncio.to_thread(inspect_live, s, app, uid, project, env, name)
            previous = environment(files[path])
            runtime, refs = service_runtime.describe(name, previous)
            spread = "topologySpreadConstraints" in pod_spec(files[path])
            standard = (
                files[path]
                == manifests(
                    project, env, original_spec, s.gitops_web_url, entries=previous, spread=spread
                )[path]
            )
            if not edit:
                return dict(
                    readiness_path=original_spec.readiness_path if env == "prod" and standard else None,
                    exposure=original_spec.exposure,
                    runtime=runtime.model_dump(),
                    head=head,
                    uid=uid,
                    prune=prune,
                    resources=original_spec.model_dump(include={"cpu", "memory", "replicas"}),
                )
            for revision in {edit.head, row["revision"]} - {head}:
                if (
                    not revision
                    or not re.fullmatch(releases.SHA, revision)
                    or releases.release_inputs(await writer.tree_files(revision), root)
                    != releases.release_inputs(tree, root)
                ):
                    raise gitops.conflict()
            if edit.action == "delete":
                if not prune or edit.resources:
                    raise HTTPException(409, "Verify onprem-services sync and deletion settings.")
                entries = []
                updates = removal(tree, project, env, name, path)
            else:
                entries, additions = service_runtime.prepare(name, edit.runtime or runtime, previous)
                runtime_changed = entries != previous
                repair = (
                    env == "prod"
                    and edit.readiness_path
                    and edit.readiness_path != original_spec.readiness_path
                    and row["health"] == "Degraded"
                )
                if (
                    not edit.resources
                    or row["sync"] != "Synced"
                    or (
                        row["health"] != "Healthy"
                        and not repair
                        and not (runtime_changed and row["health"] == "Degraded")
                    )
                ):
                    raise HTTPException(409, "Wait for a healthy, synced deployment.")
                new = original_spec.model_copy(update=edit.resources.model_dump())
                if edit.exposure is not None:
                    if edit.exposure == "public" and edit.confirmation != app:
                        raise HTTPException(400, "Confirm public access.")
                    if edit.exposure != "internal" and not getattr(s, "apps_domain", None):
                        raise HTTPException(
                            409, "Ask an administrator to configure service HTTPS endpoints."
                        )
                    new.exposure = edit.exposure
                if env == "prod":
                    if not standard and not edit.readiness_path:
                        raise HTTPException(
                            409, "Review the HTTP readiness path in Settings before upgrading."
                        )
                    new.readiness_path = edit.readiness_path or original_spec.readiness_path
                if not runtime_changed and new == original_spec and (standard or env != "prod"):
                    raise HTTPException(409, "No resource changes.")
                capacity(quota, new, original_spec, surge=env == "prod")
                updates = {
                    path: manifests(
                        project,
                        env,
                        new,
                        s.gitops_web_url,
                        workspace_access=standard,
                        entries=entries,
                        spread=spread,
                    )[path]
                }
                await registry.verify(s, ns, new.repository, None, new.digest)
                if not auto:
                    await releases.sync(s, app, ns + "-apps", expected_uid=uid)
                await asyncio.to_thread(service_runtime.store, s, ns, entries, additions)
            result = await writer.write(head, updates, f"{edit.action} {app}", f"Portal actor: {user.id}")
            revision = result["commit"]
            submitted = True
            if not auto and edit.action == "configure":
                try:
                    await releases.sync(s, app, ns + "-apps", revision)
                except (httpx.HTTPError, OSError):
                    submitted = False
            image = original_spec.repository + "@" + original_spec.digest
            await conn.execute(
                """INSERT INTO portal_releases
              (issuer,application,application_uid,actor,username,previous_image,target_image,revision,action,submitted)
              VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                (auth.issuer, app, uid, user.id, user.name, image, image, revision, edit.action, submitted),
            )
            if env == "dev" and edit.action == "delete":
                await conn.execute(
                    "DELETE FROM development_delivery WHERE issuer=%s AND uid=%s", (auth.issuer, uid)
                )
            result = {"revision": revision, "submitted": submitted}
            if edit.action == "configure":
                result["_before"] = {
                    "before_" + key: value
                    for key, value in original_spec.model_dump(
                        include={"cpu", "memory", "replicas", "exposure"}
                    ).items()
                }
            if entries != previous:
                _, active = service_runtime.describe(name, entries)
                result["_runtime"] = {
                    "runtime_digest": service_runtime.fingerprint(entries),
                    "retired_keys": sorted(set(refs.values()) - set(active.values())),
                }
            return result


def router(ctx: Context):
    api = APIRouter(prefix="/projects/{project}/services/{env}/{name}/settings")
    Viewer = ctx.viewer

    @api.get("")
    async def plan(project: ProjectId, env: Environment, name: str, user: Viewer):
        return await manage(ctx, user, project, env, name)

    @api.post("")
    async def apply(
        project: ProjectId, env: Environment, name: str, user: Viewer, request: Request, edit: Edit
    ):
        if not ctx.auth.origin or request.headers.get("origin") != ctx.auth.origin:
            raise HTTPException(403, "Invalid request origin.")
        releases.authorize(ctx, user, project, env)
        if not user.admin and user.roles.get(project) != "owner":
            raise HTTPException(403, "Project owner required.")
        return await track(
            ctx,
            user,
            project,
            env,
            name,
            edit.action,
            dict(
                uid=edit.uid,
                **({"exposure": edit.exposure} if edit.exposure else {}),
                **(edit.resources.model_dump() if edit.resources else {}),
                **(
                    {"readiness_path": edit.readiness_path} if env == "prod" and edit.readiness_path else {}
                ),
            ),
            lambda: manage(ctx, user, project, env, name, edit),
        )

    return api
