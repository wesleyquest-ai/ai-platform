import asyncio
import logging
from typing import Annotated, Literal

import httpx
from fastapi import APIRouter, Depends, HTTPException, Path, Query, Response
from kubernetes.client.exceptions import ApiException
from kubernetes.config import ConfigException
from urllib3.exceptions import HTTPError

from .. import demo
from ..core.auth import Principal
from ..core.schemas import (
    KubernetesProjectDetail,
    KubernetesProjects,
    ProjectDetail,
    ProjectPage,
    Projects,
    ProjectUsage,
)
from ..integrations import deployments, kubernetes, nfs_usage, pod_logs, prometheus, workspaces
from ..rendering import project_renderer
from ..services.directories import deployment_page, project_page, state
from .dependencies import Context
from .service_access import traffic

logger = logging.getLogger(__name__)


def _cluster_connection_error(error: Exception) -> HTTPException:
    logger.warning("Kubernetes project connection failed (%s)", type(error).__name__)
    return HTTPException(status_code=503, detail="The portal could not connect to Kubernetes.")


def router(ctx: Context) -> APIRouter:
    api = APIRouter()
    settings = ctx.settings
    Viewer = ctx.viewer

    def require_project(user: Principal | None, project: str) -> None:
        if user is not None and not user.can_read(project):
            raise HTTPException(403, "You do not have access to this project.")

    @api.get("/deployments")
    async def releases(
        user: Viewer,
        project: str | None = None,
        application: str | None = None,
        page: int | None = Query(None, ge=1),
        env: Literal["", "dev", "prod"] = "",
        q: str = "",
        status: Literal["", "Healthy", "Progressing", "attention"] = "",
        sort: Literal["", "name", "recent"] = "",
        pin: list[str] = Query(default=[]),
        release: str = "",
        scope: str = "",
        summary: bool = False,
    ):
        if user is None:
            raise HTTPException(401, "Sign in to view deployments.")
        if project is not None:
            require_project(user, project)
        if settings.kubernetes_mode == "demo" or not settings.projects_file:
            raise HTTPException(503, "Deployment tracking requires a live project catalog.")
        allowed = {key for key in ctx.project_ids() if user.can_read(key)}
        if project is not None:
            if project not in allowed:
                raise HTTPException(404, "Project not found")
            allowed = {project}
        try:
            if application:
                if not project:
                    raise HTTPException(400, "Select a project for deployment details.")
                rows = await asyncio.to_thread(deployments.read, settings, allowed, application)
                for row in rows:
                    row["state"] = state(row)
                    uid = row.pop("_uid", None)
                    if row.get("external_url"):
                        row["traffic"] = await traffic(ctx.auth.redis, uid)
                return rows
            kwargs = {"summary": True} if summary and not page else {}
            rows = await asyncio.to_thread(deployments.read, settings, allowed, **kwargs)
            for row in rows:
                row["state"] = state(row)
            if page:
                return deployment_page(rows, page, env, q, status, sort, pin, release, scope)
            if summary:
                fields = (
                    "project",
                    "service",
                    "application",
                    "environment",
                    "health",
                    "sync",
                    "operation",
                    "ready",
                    "desired",
                    "state",
                )
                return [{key: row.get(key) for key in fields} for row in rows]
            return rows
        except (ApiException, ConfigException, HTTPError, OSError) as exc:
            raise HTTPException(503, "Deployment data unavailable. Check portal-reader access.") from exc

    @api.get("/projects")
    def projects(
        user: Viewer,
        page: int | None = Query(None, ge=1),
        size: int = Query(10, ge=1, le=50),
        q: str = "",
        status: str = "",
        sort: Literal["", "name", "namespace", "status"] = "",
        desc: bool = False,
    ) -> Projects | ProjectPage | KubernetesProjects:
        result = project_rows(user)
        if page and not result.demo:
            return ProjectPage(**project_page(result, page, size, q, status, sort, desc))
        return result

    def project_rows(user):
        if settings.kubernetes_mode == "demo":
            return Projects(
                items=[project for project in demo.PROJECTS if user is None or user.can_read(project.id)]
            )
        try:
            registry = ctx.definitions()
            namespaces = {
                namespace
                for namespace in (registry if settings.projects_file else settings.kubernetes_namespaces)
                if user is None or user.can_read(namespace)
            }
            if not namespaces:
                return KubernetesProjects(items=[])
            expected = {
                key: project_renderer.hard_limits(registry[key].model_dump())
                for key in namespaces
                if key in registry and user and user.admin
            }
            by_namespace = {
                project_renderer.development_namespace(key) if key in registry else key: key
                for key in namespaces
            }
            result = kubernetes.read_projects(
                set(by_namespace),
                settings.kubernetes_mode,
                settings.kubeconfig,
                {ns: expected[key] for ns, key in by_namespace.items() if key in expected},
            )
            prod = {
                key + "-prod": key
                for key in namespaces
                if user and key in registry and registry[key].production
            }
            production_states = {}
            if prod:
                production_states = {
                    prod[item.namespace]: item.status
                    for item in kubernetes.read_projects(
                        set(prod), settings.kubernetes_mode, settings.kubeconfig
                    ).items
                }
            for project in result.items:
                project.id = by_namespace[project.namespace]
                if project.id in registry:
                    if project.id in production_states:
                        project.development_status = project.status
                        project.production_status = production_states[project.id]
                        priority = [
                            "Unavailable",
                            "Needs attention",
                            "Healthy",
                            "Completed",
                            "No workloads",
                        ]
                        project.status = min(
                            (project.status, project.production_status), key=priority.index
                        )
                    project.name = registry[project.id].name
                    project.pod_quota = registry[project.id].development.pods
            return result
        except (ConfigException, HTTPError, OSError) as exc:
            raise _cluster_connection_error(exc) from exc

    @api.get("/projects/{project_id}")
    def project_detail(project_id: str, user: Viewer) -> ProjectDetail | KubernetesProjectDetail:
        require_project(user, project_id)
        if settings.kubernetes_mode != "demo" and project_id in ctx.project_ids():
            try:
                namespace = (
                    project_renderer.development_namespace(project_id)
                    if settings.projects_file
                    else project_id
                )
                detail = kubernetes.read_project(namespace, settings.kubernetes_mode, settings.kubeconfig)
                detail.id = project_id
                definition = ctx.definitions().get(project_id)
                if definition:
                    detail.name = definition.name
                if user and (user.admin or user.roles.get(project_id) in {"developer", "owner"}):
                    detail.native_workspaces = settings.workspace_enabled and user.roles.get(
                        project_id
                    ) in {"developer", "owner"}
                return detail
            except ApiException as exc:
                logger.warning("Kubernetes project read failed (status %s)", exc.status)
                message = "Kubernetes project data is unavailable."
                if exc.status in {401, 403}:
                    message = "The portal lacks Kubernetes read access for this project."
                raise HTTPException(status_code=503, detail=message) from exc
            except (ConfigException, HTTPError, OSError) as exc:
                raise _cluster_connection_error(exc) from exc
        if (settings.projects_file or user is not None) and settings.kubernetes_mode != "demo":
            raise HTTPException(404, "Project not found")
        project = demo.PROJECT_DETAILS.get(project_id)
        if project is None:
            raise HTTPException(status_code=404, detail="Project not found")
        return project

    def readable_project(project_id: str, user: Viewer, environment: Literal["dev", "prod"] = "dev") -> str:
        require_project(user, project_id)
        if settings.kubernetes_mode == "demo" or project_id not in ctx.project_ids():
            raise HTTPException(404, "Project usage is not available")
        if environment == "prod":
            target = ctx.definitions().get(project_id) if settings.projects_file and user else None
            if not target or not target.production:
                raise HTTPException(404, "Production environment unavailable")
            return project_id + "-prod"
        return project_renderer.development_namespace(project_id) if settings.projects_file else project_id

    LiveProject = Annotated[str, Depends(readable_project)]

    @api.get("/projects/{project_id}/pods/{pod}/logs")
    def logs(
        project_id: str,
        pod: Annotated[str, Path(pattern=r"^[a-z0-9][a-z0-9.-]{0,252}$")],
        user: Viewer,
        response: Response,
        environment: Literal["dev", "prod"] = "dev",
        container: str | None = None,
        previous: bool = False,
    ):
        if user is None:
            raise HTTPException(401, "Sign in to read logs.")
        role = user.roles.get(project_id)
        if not (user.admin or role == "owner" or (role == "developer" and environment == "dev")):
            raise HTTPException(403, "Log access is restricted for this environment.")
        namespace = readable_project(project_id, user, environment)
        owner = None
        if environment == "dev" and role in ("developer", "owner") and settings.workspace_enabled:
            owner = workspaces.identity(ctx.auth.issuer, user.id)
        response.headers["Cache-Control"] = "private, no-store"
        return pod_logs.snapshot(settings, namespace, pod, container, previous, owner)

    @api.get("/projects/{project_id}/production")
    def production(project_id: str, user: Viewer):
        if not user:
            raise HTTPException(401, "Sign in to view production.")
        require_project(user, project_id)
        target = ctx.definitions().get(project_id)
        if not target:
            raise HTTPException(404, "Project not found")
        if not target.production:
            return {"configured": False}
        ns = project_id + "-prod"
        result = {"configured": True, "namespace": ns, "quota": target.production}
        try:
            detail = kubernetes.read_project(ns, settings.kubernetes_mode, settings.kubeconfig)
            state = kubernetes.quota_status(
                ns,
                settings.kubernetes_mode,
                settings.kubeconfig,
                project_renderer.hard_limits(target.model_dump(), "production"),
            )
            return {
                **result,
                "state": state,
                "quotas": detail.quotas,
                "pods": detail.pods,
                "status": detail.status,
            }
        except (ApiException, ConfigException, HTTPError, OSError, ValueError, ArithmeticError):
            return {**result, "state": "Unavailable"}

    @api.get("/projects/{project_id}/usage")
    async def project_usage(project_id: LiveProject) -> ProjectUsage:
        return await prometheus.read_usage(settings.prometheus_url, project_id)

    @api.get("/projects/{project_id}/history")
    async def history(
        project_id: LiveProject, window: Literal["1h", "6h", "24h", "7d"] = "1h"
    ) -> list[prometheus.HistoryPoint]:
        if not settings.prometheus_url:
            raise HTTPException(503, "Prometheus is not configured.")
        try:
            return await prometheus.read_history(settings.prometheus_url, project_id, window)
        except (httpx.HTTPError, ValueError) as exc:
            raise HTTPException(503, "Usage history is unavailable.") from exc

    @api.get("/projects/{project_id}/pod-metrics")
    async def pod_metrics(project_id: LiveProject) -> dict[str, prometheus.PodMetrics]:
        if not settings.prometheus_url:
            raise HTTPException(503, "Prometheus is not configured.")
        try:
            return await prometheus.read_pod_metrics(settings.prometheus_url, project_id)
        except (httpx.HTTPError, ValueError) as exc:
            raise HTTPException(503, "Pod metrics are unavailable.") from exc

    @api.get("/projects/{project_id}/storage-usage")
    async def storage_usage(project_id: LiveProject, user: Viewer):
        if not user:
            raise HTTPException(401, "Sign in to view storage usage.")
        if not settings.prometheus_url or not project_id.endswith("-dev"):
            return {}
        owner = workspaces.identity(ctx.auth.issuer, user.id)
        try:
            visible = await asyncio.to_thread(nfs_usage.claims, settings, project_id, owner)
        except (ApiException, ConfigException, HTTPError, OSError) as exc:
            raise _cluster_connection_error(exc) from exc
        return await nfs_usage.read(settings.prometheus_url, project_id, visible)

    @api.get("/projects/{project_id}/inventory/{section}")
    def inventory(
        project_id: LiveProject,
        section: Literal["events", "storage", "workloads"],
    ) -> list[dict[str, str]]:
        try:
            return kubernetes.read_inventory(
                project_id, settings.kubernetes_mode, settings.kubeconfig, section
            )
        except (ApiException, ConfigException, HTTPError, OSError) as exc:
            raise HTTPException(
                503, "Cannot read project resources. Check portal-reader permissions."
            ) from exc

    return api
