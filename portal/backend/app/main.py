import logging
from contextlib import asynccontextmanager
from typing import Annotated

import httpx
from fastapi import APIRouter, Depends, FastAPI, HTTPException, Response
from fastapi.responses import JSONResponse
from kubernetes.client.exceptions import ApiException
from kubernetes.config import ConfigException
from pydantic import HttpUrl
from pydantic_settings import BaseSettings, SettingsConfigDict
from redis.exceptions import RedisError
from urllib3.exceptions import HTTPError

from . import demo
from .auth import Authentication, OIDCSettings, Principal
from .integrations import infrastructure, kubernetes, prometheus
from .schemas import (
    Activities,
    Health,
    InfrastructureDisabled,
    InfrastructureSnapshot,
    InfrastructureSummary,
    KubernetesProjectDetail,
    KubernetesProjects,
    OverviewUsage,
    ProjectDetail,
    Projects,
    ProjectUsage,
    Resources,
    Services,
    Summary,
    Workspaces,
)

logger = logging.getLogger(__name__)


class Settings(BaseSettings, OIDCSettings):
    model_config = SettingsConfigDict(env_file=".env", env_prefix="PORTAL_")
    service_urls: dict[str, HttpUrl] = {}
    registry_name: str = "Container Registry"
    kubernetes_mode: kubernetes.KubernetesMode = "demo"
    kubeconfig: str | None = None
    kubernetes_namespaces: set[str] = {"project-a", "project-b"}
    prometheus_url: HttpUrl | None = None
    infrastructure_enabled: bool = False
    infrastructure_platform_namespaces: set[str] = {"argocd", "monitoring", "portal-dev"}


def _cluster_connection_error(error: Exception) -> HTTPException:
    logger.warning("Kubernetes project connection failed (%s)", type(error).__name__)
    return HTTPException(status_code=503, detail="The portal could not connect to Kubernetes.")


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings()
    auth = Authentication(settings)
    Viewer = Annotated[Principal | None, Depends(auth.require_user)]

    async def prevent_caching(response: Response) -> None:
        response.headers["Cache-Control"] = "no-store"

    api = APIRouter(prefix="/api/v1", dependencies=[Depends(auth.require_user), Depends(prevent_caching)])
    public = APIRouter(prefix="/api/v1")

    def require_project(user: Principal | None, project: str) -> None:
        if user is not None and not user.can_read(project):
            raise HTTPException(403, "You do not have access to this project.")

    @public.get("/health")
    def health() -> Health:
        return Health()

    @api.get("/overview/summary")
    def summary(user: Viewer) -> Summary:
        return Summary(
            total_projects=sum(user is None or user.can_read(project.id) for project in demo.PROJECTS),
            active_workspaces=sum(
                workspace.status == "Running" and (user is None or user.can_read(workspace.project))
                for workspace in demo.WORKSPACES
            ),
            running_jobs=6,
            registered_models=12,
        )

    @api.get("/overview/resources")
    def resources() -> Resources:
        return Resources(items=demo.RESOURCES, trend=demo.TREND)

    @api.get("/overview/services")
    def services() -> Services:
        return Services(
            items=[
                service.model_copy(
                    update={
                        "url": settings.service_urls.get(key),
                        "name": settings.registry_name if key == "registry" else service.name,
                    }
                )
                for key, service in demo.SERVICES.items()
            ]
        )

    @api.get("/overview/activities")
    def activities(user: Viewer) -> Activities:
        return Activities(
            items=[
                activity for activity in demo.ACTIVITIES if user is None or user.can_read(activity.project)
            ]
        )

    async def read_infrastructure(
        *, detailed: bool = False
    ) -> InfrastructureSnapshot | InfrastructureDisabled:
        if not settings.infrastructure_enabled:
            return InfrastructureDisabled()
        if settings.prometheus_url is None:
            raise HTTPException(status_code=503, detail="Prometheus is not configured.")
        try:
            return await infrastructure.read_snapshot(
                settings.prometheus_url,
                settings.kubernetes_namespaces,
                settings.infrastructure_platform_namespaces,
                detailed=detailed,
            )
        except (httpx.HTTPError, ValueError) as exc:
            logger.warning("Infrastructure metrics query failed (%s)", type(exc).__name__)
            raise HTTPException(
                status_code=503, detail="Infrastructure metrics are temporarily unavailable."
            ) from exc

    @api.get("/overview/usage")
    async def overview_usage(user: Viewer) -> OverviewUsage | InfrastructureDisabled:
        snapshot = await read_infrastructure()
        if isinstance(snapshot, InfrastructureDisabled):
            return snapshot
        membership = None
        resources = {}
        if settings.kubernetes_mode != "demo" and settings.prometheus_url:
            visible = {
                name for name in settings.kubernetes_namespaces if user is None or user.can_read(name)
            }
            try:
                if visible:
                    resources = await infrastructure.project_resources(
                        snapshot, visible, settings.prometheus_url
                    )
                if user is not None:
                    membership = infrastructure.membership_usage(
                        resources, visible.intersection(user.projects)
                    )
            except (httpx.HTTPError, ValueError) as exc:
                logger.warning("Project quota metrics unavailable (%s)", type(exc).__name__)
        return OverviewUsage(
            projects=resources,
            evaluated_at=snapshot.evaluated_at,
            capacity=snapshot.capacity,
            allocatable=snapshot.allocatable,
            usage=snapshot.usage,
            membership=membership,
        )

    @api.get("/infrastructure")
    async def infrastructure_snapshot(user: Viewer) -> InfrastructureSnapshot | InfrastructureDisabled:
        if user is not None and not user.admin:
            raise HTTPException(403, "Administrator access is required.")
        return await read_infrastructure(detailed=True)

    @api.get("/infrastructure/summary")
    async def infrastructure_summary() -> InfrastructureSummary | InfrastructureDisabled:
        snapshot = await read_infrastructure()
        if isinstance(snapshot, InfrastructureDisabled):
            return snapshot
        platform = next(group.usage for group in snapshot.usage_groups if group.name == "platform")
        return InfrastructureSummary(
            evaluated_at=snapshot.evaluated_at,
            capacity=snapshot.capacity,
            allocatable=snapshot.allocatable,
            usage=snapshot.usage,
            platform_usage=platform,
        )

    @api.get("/projects")
    def projects(user: Viewer) -> Projects | KubernetesProjects:
        if settings.kubernetes_mode == "demo":
            return Projects(
                items=[project for project in demo.PROJECTS if user is None or user.can_read(project.id)]
            )
        try:
            namespaces = {
                namespace
                for namespace in settings.kubernetes_namespaces
                if user is None or user.can_read(namespace)
            }
            if not namespaces:
                return KubernetesProjects(items=[])
            return kubernetes.read_projects(namespaces, settings.kubernetes_mode, settings.kubeconfig)
        except (ConfigException, HTTPError, OSError) as exc:
            raise _cluster_connection_error(exc) from exc

    @api.get("/projects/{project_id}")
    def project_detail(project_id: str, user: Viewer) -> ProjectDetail | KubernetesProjectDetail:
        require_project(user, project_id)
        if settings.kubernetes_mode != "demo" and project_id in settings.kubernetes_namespaces:
            try:
                return kubernetes.read_project(project_id, settings.kubernetes_mode, settings.kubeconfig)
            except ApiException as exc:
                logger.warning("Kubernetes project read failed (status %s)", exc.status)
                message = "Kubernetes project data is unavailable."
                if exc.status in {401, 403}:
                    message = "The portal lacks Kubernetes read access for this project."
                raise HTTPException(status_code=503, detail=message) from exc
            except (ConfigException, HTTPError, OSError) as exc:
                raise _cluster_connection_error(exc) from exc
        if user is not None and settings.kubernetes_mode != "demo":
            raise HTTPException(404, "Project not found")
        project = demo.PROJECT_DETAILS.get(project_id)
        if project is None:
            raise HTTPException(status_code=404, detail="Project not found")
        return project

    @api.get("/projects/{project_id}/usage")
    async def project_usage(project_id: str, user: Viewer) -> ProjectUsage:
        require_project(user, project_id)
        if settings.kubernetes_mode == "demo" or project_id not in settings.kubernetes_namespaces:
            raise HTTPException(status_code=404, detail="Project usage is not available")
        return await prometheus.read_usage(settings.prometheus_url, project_id)

    @api.get("/workspaces")
    def workspaces(user: Viewer) -> Workspaces:
        return Workspaces(
            items=[
                workspace
                for workspace in demo.WORKSPACES
                if user is None or user.can_read(workspace.project)
            ]
        )

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        try:
            yield
        finally:
            if auth.redis is not None:
                await auth.redis.aclose()

    app = FastAPI(title="AI Platform Portal API", version="0.1.0", lifespan=lifespan)

    @app.exception_handler(RedisError)
    async def session_store_error(request, error: RedisError) -> JSONResponse:
        logger.warning("Portal session store unavailable (%s)", type(error).__name__)
        return JSONResponse(
            {"detail": "Sign-in sessions are temporarily unavailable."},
            status_code=503,
            headers={"Cache-Control": "no-store"},
        )

    app.state.authentication = auth
    app.include_router(public)
    app.include_router(auth.router())
    app.include_router(api)
    return app


app = create_app()
