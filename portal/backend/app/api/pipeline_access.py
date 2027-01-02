"""Administrator opt-in. Only GitOps can install the task policies and grants."""

import asyncio
import json
import re
from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from kubernetes.client import CustomObjectsApi
from kubernetes.client.exceptions import ApiException
from pydantic import BaseModel, ConfigDict, Field

from ..catalog import ProjectId
from ..integrations import airflow, gitops, kubernetes, registry
from ..rendering.project_renderer import marker
from ..services import releases
from .pipeline_releases import PUBLISHERS, ROOT, require

ACCESS = ROOT + "access/"
PROFILE = ACCESS + "publisher.json"
Environment = Literal["dev", "prod"]


class Enable(BaseModel):
    model_config = ConfigDict(extra="forbid")
    head: str = Field(pattern=r"^[a-f0-9]{40}$")
    uid: str
    aliases: list[str] = Field(max_length=64)


def state(settings, project, env):
    ns = project + "-" + env
    with kubernetes._core_api(settings.kubernetes_mode, settings.kubeconfig) as api:
        meta = api.read_namespace(ns, _request_timeout=kubernetes._TIMEOUT).metadata
        labels = meta.labels or {}
        require(
            not meta.deletion_timestamp
            and labels.get("platform.ai-platform.io/project") == project
            and labels.get("platform.ai-platform.io/environment")
            == ("production" if env == "prod" else "development")
            and labels.get("pod-security.kubernetes.io/enforce") == "restricted",
            "Check project namespace and security policy.",
        )
        custom = CustomObjectsApi(api.api_client)

        def app(name):
            try:
                return custom.get_namespaced_custom_object(
                    "argoproj.io",
                    "v1alpha1",
                    "argocd",
                    "applications",
                    name,
                    _request_timeout=kubernetes._TIMEOUT,
                )["status"]
            except ApiException as exc:
                if exc.status == 404:
                    return {}
                raise

        def ready(row):
            return (
                row.get("sync", {}).get("status") == "Synced"
                and row.get("health", {}).get("status") == "Healthy"
            )

        access = app("pipeline-access-" + env)
        granted = any(
            o.get("namespace") == ns
            and o["kind"] == "RoleBinding"
            and o["name"] == "pipeline-launcher"
            and o.get("status") == "Synced"
            for o in access.get("resources", [])
        )
        installed = ready(app("airflow-" + env)) and ready(app(ns + "-policies"))
    cfg, _ = airflow.connection(settings, project, env)
    if not access:
        status = "Not installed"
    elif access.get("operationState", {}).get("phase") in ("Error", "Failed") and not ready(access):
        status = "Sync failed"
    elif not ready(access) or not installed:
        status = "Waiting for sync"
    elif granted:
        status = "Enabled" if cfg else "Waiting for credentials"
    else:
        status = "Ready to enable"
    return {"status": status, "uid": meta.uid, "count": len(cfg["dags"]) if cfg else 0}


def plan(files, project, env, uid, aliases=None):
    path = ACCESS + env + ".json"
    require(
        files.get(path) and not files.get(marker(project)),
        "Check the access catalog and project deletion status.",
    )
    project_cfg = json.loads(files[gitops.CATALOG]).get(project)
    require(
        project_cfg and (env == "dev" or project_cfg.get("production")), "Environment no longer registered."
    )
    enabled = json.loads(files[path])
    require(project not in enabled, "Activation already submitted. Refresh the integration.")
    enabled[project] = {"uid": uid}
    changes = {path: json.dumps(enabled, indent=2, sort_keys=True) + "\n"}
    publishers = json.loads(files[PUBLISHERS])
    key = project + "/airflow-dags"
    existing = publishers.get(key)
    require(env == "dev" or existing, "Enable Development before Production.")
    profile = existing or json.loads(files[PROFILE])
    if env == "dev":
        require(
            all(cfg["uid"] == uid for name, cfg in publishers.items() if name.startswith(project + "/")),
            "Development namespace changed.",
        )
    images = profile["images"]
    require(images and profile["actors"], "Configure the trusted airflow-dags publisher first.")
    if aliases is not None:
        require(aliases and set(aliases) <= images.keys(), "Choose approved project images.")
        if existing:
            require(set(aliases) == images.keys(), "Keep the registered image policy.")
        else:
            publishers[key] = {
                **profile,
                "uid": uid,
                "automatic": True,
                "images": {alias: images[alias] for alias in aliases},
            }
            changes[PUBLISHERS] = json.dumps(publishers, indent=2, sort_keys=True) + "\n"
    return {"images": images, "fixed": bool(existing), "uid": uid}, changes


def router(ctx):
    api = APIRouter()
    Viewer = ctx.viewer
    path = "/projects/{project}/integrations/airflow/access"

    @api.get(path)
    async def status(project: ProjectId, user: Viewer):
        ctx.require_operator(user)
        target = ctx.definitions().get(project)
        if not target:
            raise HTTPException(404, "Project unavailable.")
        async with releases.upstream():
            return {
                env: await asyncio.to_thread(state, ctx.settings, project, env)
                for env in (["dev", "prod"] if target.production else ["dev"])
            }

    async def activate(project, env, user, body=None):
        ctx.require_operator(user)
        releases.authorize(ctx, user, project, env)
        require(
            re.fullmatch(r"project-[a-z0-9]+(?:-[a-z0-9]+)*", project) and len(project) <= 50,
            "Invalid project.",
        )
        s = ctx.settings
        async with releases.upstream():
            live = await asyncio.to_thread(state, s, project, env)
            require(live["status"] == "Ready to enable", live["status"])
            async with gitops.writer(
                s.gitops_repository,
                s.gitops_write_token,
                s.gitops_web_url if s.gitops_provider == "gitlab" else None,
            ) as writer:
                head, files = await writer.read(
                    [ACCESS + env + ".json", PROFILE, PUBLISHERS, gitops.CATALOG, marker(project)]
                )
                if body:
                    require(
                        body.uid == live["uid"] and body.head == head,
                        "Project or GitOps revision changed. Review again.",
                    )
                info, changes = plan(files, project, env, live["uid"], body.aliases if body else None)
                if not body:
                    return {**info, "head": head}
                for alias in body.aliases:
                    image = info["images"][alias]
                    if image["private"]:
                        await asyncio.to_thread(
                            registry.credentials, s, project + "-" + env, image["repository"]
                        )
                return await writer.write(
                    head,
                    changes,
                    f"Enable Airflow for {project}-{env}",
                    f"Portal actor: {user.id}\nNamespace: {body.uid}",
                )

    @api.get(path + "/{env}")
    async def review(project: ProjectId, env: Environment, user: Viewer):
        return await activate(project, env, user)

    @api.post(path + "/{env}")
    async def enable(project: ProjectId, env: Environment, user: Viewer, request: Request, body: Enable):
        if not ctx.auth.origin or request.headers.get("origin") != ctx.auth.origin:
            raise HTTPException(403, "Invalid request origin.")
        return await activate(project, env, user, body)

    return api
