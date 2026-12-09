from fastapi import APIRouter, FastAPI, HTTPException
from pydantic import HttpUrl
from pydantic_settings import BaseSettings, SettingsConfigDict

from . import demo
from .schemas import (
    Activities,
    Health,
    ProjectDetail,
    Projects,
    Resources,
    Services,
    Summary,
    Workspaces,
)


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_prefix="PORTAL_")
    service_urls: dict[str, HttpUrl] = {}
    registry_name: str = "Container Registry"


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
    def projects() -> Projects:
        return Projects(items=demo.PROJECTS)

    @api.get("/projects/{project_id}")
    def project_detail(project_id: str) -> ProjectDetail:
        project = demo.PROJECT_DETAILS.get(project_id)
        if project is None:
            raise HTTPException(status_code=404, detail="Project not found")
        return project

    @api.get("/workspaces")
    def workspaces() -> Workspaces:
        return Workspaces(items=demo.WORKSPACES)

    app = FastAPI(title="AI Platform Portal API", version="0.1.0")
    app.include_router(api)
    return app


app = create_app()
