"""Project service registration through one conditional GitOps commit."""

import asyncio
from typing import Annotated, Literal

import yaml
from fastapi import APIRouter, HTTPException, Query, Request
from kubernetes import client
from kubernetes.client.exceptions import ApiException
from pydantic import BaseModel, ConfigDict, Field, HttpUrl, field_validator

from ..catalog import ProjectId, adapter
from ..integrations import deployments, gitops, registry, service_runtime
from ..integrations.kubernetes import _TIMEOUT, _core_api, _pages
from ..integrations.workspaces import SERVICE_ACCESS
from ..rendering.cluster_config import SERVICES_DIR
from ..rendering.service_renderer import registration
from ..services import releases
from ..services.rollout import capacity, current_quota
from ..services.service_operations import track
from .dependencies import Context

MANAGED = SERVICES_DIR
Environment = Literal["dev", "prod"]


class Resources(BaseModel):
    model_config = ConfigDict(extra="forbid")
    cpu: int = Field(ge=1, le=100000, strict=True)
    memory: int = Field(ge=16, le=1048576, strict=True)
    replicas: int = Field(ge=1, le=100, strict=True)


ReadinessPath = Annotated[str, Field(pattern=r"^/[A-Za-z0-9/_.-]*$", max_length=128)]


Exposure = Literal["internal", "authenticated", "public"]


class Service(Resources):
    runtime: service_runtime.Runtime = Field(default_factory=service_runtime.Runtime, exclude=True)
    exposure: Exposure = "internal"
    model_config = ConfigDict(extra="forbid")
    name: str = Field(pattern=r"^[a-z](?:[a-z0-9-]*[a-z0-9])?$", max_length=48)
    repository: str = Field(pattern=f"^{registry.REPOSITORY}$", max_length=255)
    readiness_path: ReadinessPath = "/"
    source: HttpUrl | None = None
    digest: str = Field(pattern=f"^{releases.DIGEST}$")
    tag: str | None = Field(default=None, pattern=f"^{registry.TAG}$")
    port: int = Field(ge=1024, le=65535, strict=True)
    confirmation: str = ""

    @field_validator("source")
    @classmethod
    def clean_url(cls, value):
        if value and (
            value.scheme != "https" or value.username or value.password or value.query or value.fragment
        ):
            raise ValueError("Use an HTTPS repository link without credentials, query or fragment.")
        return value


def check_cluster(settings, ns, app, spec):
    with _core_api(settings.kubernetes_mode, settings.kubeconfig) as api:
        argo = client.CustomObjectsApi(api.api_client)

        def read(resource, name):
            try:
                return argo.get_namespaced_custom_object(
                    "argoproj.io", "v1alpha1", "argocd", resource, name, _request_timeout=_TIMEOUT
                )
            except ApiException as exc:
                if exc.status != 404:
                    raise
                return None

        parent = read("applications", "services") or {}
        parent_spec = parent.get("spec", {})
        source = parent_spec.get("source", {})
        automatic = (parent_spec.get("syncPolicy") or {}).get("automated")
        if (
            source.get("path") != MANAGED
            or source.get("targetRevision") != "main"
            or source.get("repoURL", "").removesuffix(".git") != settings.gitops_web_url
            or parent_spec.get("project") != "project-policies"
            or parent_spec.get("destination")
            != {"server": "https://kubernetes.default.svc", "namespace": "argocd"}
            or not isinstance(automatic, dict)
            or automatic.get("enabled") is False
            or parent.get("metadata", {}).get("deletionTimestamp")
        ):
            raise HTTPException(409, "Ask an administrator to configure services.")
        if read("applications", app):
            raise HTTPException(409, "Application already registered.")
        scope = read("appprojects", ns + "-apps")
        if ns.endswith("-prod") and not scope:
            raise HTTPException(409, "Wait for production project policies.")
        apps = client.AppsV1Api(api.api_client)
        for listing in (apps.list_namespaced_deployment, api.list_namespaced_service):
            if any(item.metadata.name == spec.name for item in _pages(listing, ns)):
                raise HTTPException(409, "Service or deployment name already in use.")
        quota = current_quota(api, ns)
        capacity(quota, spec, surge=ns.endswith("-prod"))
        return bool(scope)


def manifests(project, env, spec, repo, *, workspace_access=True, rolling=True, entries=None, spread=True):
    namespace = f"{project}-{env}"
    environment = "production" if env == "prod" else "development"
    docs = registration(project, [spec.name], repo + ".git", environment)
    app = docs.pop()
    app["metadata"]["annotations"] = {deployments.PREFIX + "registered-by": "portal"}
    if spec.source:
        app["metadata"]["annotations"][deployments.PREFIX + "source"] = str(spec.source)
    root = f"apps/{project}/{spec.name}"
    k = {"apiVersion": "kustomize.config.k8s.io/v1beta1", "kind": "Kustomization"}
    meta = {"name": spec.name}
    container = {
        "name": "app",
        "image": spec.name,
        "ports": [{"name": "http", "containerPort": spec.port}],
        "readinessProbe": {"tcpSocket": {"port": "http"}, "periodSeconds": 5},
        "securityContext": {
            "allowPrivilegeEscalation": False,
            "capabilities": {"drop": ["ALL"]},
            "readOnlyRootFilesystem": True,
        },
    }
    pod = {
        "automountServiceAccountToken": False,
        "securityContext": {
            "runAsNonRoot": True,
            "runAsUser": 10001,
            "seccompProfile": {"type": "RuntimeDefault"},
        },
        "imagePullSecrets": [{"name": "service-pull"}],
        "containers": [container],
    }
    deployment = {
        "apiVersion": "apps/v1",
        "kind": "Deployment",
        "metadata": meta,
        "spec": {
            "strategy": {"type": "RollingUpdate", "rollingUpdate": {"maxSurge": 0, "maxUnavailable": 1}},
            "template": {"spec": pod},
        },
    }
    service = {
        "apiVersion": "v1",
        "kind": "Service",
        "metadata": meta,
        "spec": {"type": "ClusterIP", "ports": [{"name": "http", "port": spec.port, "targetPort": "http"}]},
    }
    base = {
        **k,
        "resources": ["deployment.yaml", "service.yaml"],
        "labels": [{"pairs": {"app.kubernetes.io/name": spec.name}, "includeSelectors": True}],
    }
    amounts = {"cpu": f"{spec.cpu}m", "memory": f"{spec.memory}Mi"}
    resources = {"limits": amounts, "requests": dict(amounts)}
    patch = {
        "apiVersion": "apps/v1",
        "kind": "Deployment",
        "metadata": meta,
        "spec": {"template": {"spec": {"containers": [{"name": "app", "resources": resources}]}}},
    }
    if spread:
        patch["spec"]["template"]["spec"]["topologySpreadConstraints"] = [
            {
                "maxSkew": 1,
                "topologyKey": "kubernetes.io/hostname",
                "whenUnsatisfiable": "ScheduleAnyway",
                "labelSelector": {"matchLabels": {"app.kubernetes.io/name": spec.name}},
            }
        ]
    if entries:
        patch["spec"]["template"]["spec"]["containers"][0]["env"] = entries
    if env == "dev" and workspace_access:
        patch["spec"]["template"]["metadata"] = {"labels": {SERVICE_ACCESS: "http"}}
    if spec.exposure != "internal":
        template = patch["spec"]["template"]
        template.setdefault("metadata", {"labels": {}})["labels"][deployments.ACCESS] = spec.exposure
    if env == "prod" and rolling:
        patch["spec"].update(
            minReadySeconds=5,
            strategy={"type": "RollingUpdate", "rollingUpdate": {"maxSurge": 1, "maxUnavailable": 0}},
        )
        template = patch["spec"]["template"]["spec"]
        template["terminationGracePeriodSeconds"] = 35
        app_container = template["containers"][0]
        app_container["readinessProbe"] = {
            "$patch": "replace",
            "httpGet": {"path": spec.readiness_path, "port": "http"},
            "periodSeconds": 5,
        }
        app_container["lifecycle"] = {"preStop": {"sleep": {"seconds": 5}}}
    overlay = {
        **k,
        "namespace": namespace,
        "resources": ["../../base"],
        "replicas": [{"name": spec.name, "count": spec.replicas}],
        "images": [{"name": spec.name, "newName": spec.repository, "digest": spec.digest}],
        "patches": [{"patch": yaml.safe_dump(patch, sort_keys=False)}],
    }
    output = {
        f"{root}/base/kustomization.yaml": base,
        f"{root}/base/deployment.yaml": deployment,
        f"{root}/base/service.yaml": service,
        f"{root}/overlays/{environment}/kustomization.yaml": overlay,
        f"{MANAGED}/{app['metadata']['name']}.yaml": app,
    }
    if docs:
        scope = docs[0]
        scope["metadata"]["annotations"] = {"argocd.argoproj.io/sync-wave": "-1"}
        output[f"{MANAGED}/{namespace}-apps.yaml"] = scope
    return {path: yaml.safe_dump(value, sort_keys=False) for path, value in output.items()}


async def register(ctx, user, project, env, spec, *, verify=None):
    releases.authorize(ctx, user, project, env)
    if not user.admin and user.roles.get(project) != "owner":
        raise HTTPException(403, "Project owner required.")
    app = f"{project}-{spec.name}-{env}"
    ns = f"{project}-{env}"
    if len(app) > 63 or spec.name.startswith("ws-") or spec.name == "portal-workspace":
        raise HTTPException(422, "Reserved or oversized service name.")
    if spec.exposure != "internal" and not getattr(ctx.settings, "apps_domain", None):
        raise HTTPException(409, "Ask an administrator to configure service HTTPS endpoints.")
    if (env == "prod" or spec.exposure == "public") and spec.confirmation != app:
        raise HTTPException(400, "Confirm service registration.")
    s = ctx.settings
    if env == "prod" and not (s.argocd_url and s.argocd_token):
        raise HTTPException(503, "Configure production sync first.")
    async with releases.upstream(), ctx.auth.memberships.pool.connection() as conn:
        await releases.guard(conn, ctx.auth, user, project)
        entries, additions = service_runtime.prepare(spec.name, spec.runtime, [])
        updates = manifests(project, env, spec, s.gitops_web_url, entries=entries)
        async with gitops.writer(
            s.gitops_repository,
            s.gitops_write_token,
            s.gitops_web_url if s.gitops_provider == "gitlab" else None,
        ) as writer:
            sibling = "dev" if env == "prod" else "prod"
            other = f"{MANAGED}/{project}-{spec.name}-{sibling}.yaml"
            overlay = (
                f"apps/{project}/{spec.name}/overlays/"
                + ("development" if env == "prod" else "production")
                + "/kustomization.yaml"
            )
            head, files = await writer.read([*updates, gitops.CATALOG, other, overlay])
            if files.get(overlay) is not None or files.get(other) is not None:
                if not files.get(other):
                    raise HTTPException(409, "This service is managed separately. Check GitOps.")
                sibling_repo, _ = releases.overlay(files.get(overlay), f"{project}-{sibling}", spec.name)
                source = yaml.safe_load(files[other])["metadata"]["annotations"].get(
                    deployments.PREFIX + "source"
                )
                if sibling_repo != spec.repository or source != (str(spec.source) if spec.source else None):
                    raise HTTPException(
                        409, "Use the same image and Git repositories in both environments."
                    )
            catalog = adapter.validate_json(files[gitops.CATALOG] or "{}")
            if project not in catalog or catalog[project] != ctx.definitions().get(project):
                raise gitops.conflict()
            tree = await writer.tree_files(head)
            if f"projects/deleting/{project}.json" in tree:
                raise HTTPException(409, "Project deletion in progress.")
            root = f"apps/{project}/{spec.name}/"
            direction = "production" if env == "prod" else "development"
            if any(p.startswith(root + "overlays/" + direction + "/") for p in tree):
                raise HTTPException(409, "Environment overlay already exists. Check GitOps.")
            if any(p.startswith(root + "base/") and p not in updates for p in tree):
                raise HTTPException(409, "Existing base is managed separately.")
            for path in list(updates):
                if files[path] is None:
                    continue
                shared = path.startswith(root + "base/") or path == f"{MANAGED}/{ns}-apps.yaml"
                if shared and files[path] == updates[path]:
                    del updates[path]
                else:
                    raise HTTPException(409, "Registration exists or base differs. Check GitOps and port.")
            scope = await asyncio.to_thread(check_cluster, s, ns, app, spec)
            if env == "dev" and scope and f"{MANAGED}/{ns}-apps.yaml" in updates:
                raise HTTPException(409, "Existing development scope is managed separately.")
            await registry.verify(s, ns, spec.repository, spec.tag, spec.digest)
            if verify:
                updates.update(await verify(head) or {})
            await asyncio.to_thread(service_runtime.store, s, ns, entries, additions)
            receipt = await writer.write(head, updates, f"register {app}", f"Portal actor: {user.id}")
            return {"application": app, "revision": receipt["commit"]}


def router(ctx: Context):
    api = APIRouter(prefix="/projects/{project}/services/{env}")
    Viewer = ctx.viewer

    @api.get("/repositories")
    async def repositories(
        project: ProjectId, env: Environment, user: Viewer, after: str = Query(default="", max_length=255)
    ):
        releases.authorize(ctx, user, project, env)
        if not user.admin and user.roles.get(project) != "owner":
            raise HTTPException(403, "Project owner required.")
        async with releases.upstream():
            return await registry.repositories(ctx.settings, f"{project}-{env}", after)

    @api.get("/development-image")
    async def development_image(
        project: ProjectId, env: Environment, user: Viewer, repository: str = Query(max_length=255)
    ):
        releases.authorize(ctx, user, project, env)
        if env != "dev" or not (user.admin or user.roles.get(project) == "owner"):
            raise HTTPException(403, "Development project owner required.")
        async with releases.upstream():
            async with registry.connection(ctx.settings, f"{project}-dev", repository) as client:
                return {"tag": "dev", "digest": await registry.digest(client, "dev")}

    @api.get("/versions")
    async def versions(
        project: ProjectId,
        env: Environment,
        user: Viewer,
        repository: str = Query(max_length=255),
        after: str = Query(default="", max_length=128),
    ):
        releases.authorize(ctx, user, project, env)
        async with releases.upstream():
            return await registry.versions(ctx.settings, f"{project}-{env}", repository, after)

    @api.post("")
    async def create(project: ProjectId, env: Environment, user: Viewer, request: Request, spec: Service):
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
            spec.name,
            "register",
            spec.model_dump(
                include={"digest", "cpu", "memory", "replicas", "port", "repository", "exposure"}
            ),
            lambda: register(ctx, user, project, env, spec),
        )

    return api
