import logging

from fastapi import APIRouter, FastAPI, HTTPException
from kubernetes.client.exceptions import ApiException
from kubernetes.config import ConfigException
from pydantic import HttpUrl
from pydantic_settings import BaseSettings, SettingsConfigDict
from urllib3.exceptions import HTTPError

from . import demo
from .integrations import kubernetes, prometheus
from .schemas import (
    Activities,
    Health,
    KubernetesProjectDetail,
    KubernetesProjects,
    ProjectDetail,
    Projects,
    ProjectUsage,
    Resources,
    Services,
    Summary,
    Workspaces,
)

logger = logging.getLogger(__name__)


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_prefix="PORTAL_")
    service_urls: dict[str, HttpUrl] = {}
    registry_name: str = "Container Registry"
    kubernetes_mode: kubernetes.KubernetesMode = "demo"
    kubeconfig: str | None = None
    kubernetes_namespaces: set[str] = {"project-a", "project-b"}
    prometheus_url: HttpUrl | None = None


def _cluster_connection_error(error: Exception) -> HTTPException:
    logger.warning("Kubernetes project connection failed (%s)", type(error).__name__)
    return HTTPException(status_code=503, detail="The portal could not connect to Kubernetes.")


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings()
    api = APIRouter(prefix="/api/v1")

    @api.get("/health")
    def health() -> Health:
        return Health()

    @api.get("/overview/summary")
    def summary() -> Summary:
        return Summary(
            total_projects=len(demo.PROJECTS),
            active_workspaces=sum(workspace.status == "Running" for workspace in demo.WORKSPACES),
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
    def activities() -> Activities:
        return Activities(items=demo.ACTIVITIES)

    @api.get("/projects")
    def projects() -> Projects | KubernetesProjects:
        if settings.kubernetes_mode == "demo":
            return Projects(items=demo.PROJECTS)
        try:
            return kubernetes.read_projects(
                settings.kubernetes_namespaces, settings.kubernetes_mode, settings.kubeconfig
            )
        except (ConfigException, HTTPError, OSError) as exc:
            raise _cluster_connection_error(exc) from exc

    @api.get("/projects/{project_id}")
    def project_detail(project_id: str) -> ProjectDetail | KubernetesProjectDetail:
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
        project = demo.PROJECT_DETAILS.get(project_id)
        if project is None:
            raise HTTPException(status_code=404, detail="Project not found")
        return project

    @api.get("/projects/{project_id}/usage")
    async def project_usage(project_id: str) -> ProjectUsage:
        if settings.kubernetes_mode == "demo" or project_id not in settings.kubernetes_namespaces:
            raise HTTPException(status_code=404, detail="Project usage is not available")
        return await prometheus.read_usage(settings.prometheus_url, project_id)

    @api.get("/workspaces")
    def workspaces() -> Workspaces:
        return Workspaces(items=demo.WORKSPACES)

    app = FastAPI(title="AI Platform Portal API", version="0.1.0")
    app.include_router(api)
    return app


app = create_app()
