import logging

import httpx
from fastapi import APIRouter

from .. import demo
from ..integrations import infrastructure
from ..schemas import (
    Activities,
    InfrastructureDisabled,
    OverviewUsage,
    Resources,
    Services,
    Summary,
    Workspaces,
)
from ..services.allocation import read_infrastructure
from .dependencies import Context

logger = logging.getLogger(__name__)


def router(ctx: Context) -> APIRouter:
    api = APIRouter()
    settings = ctx.settings
    Viewer = ctx.viewer
    ProjectIds = ctx.project_ids_dependency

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

    @api.get("/overview/usage")
    async def overview_usage(user: Viewer, ids: ProjectIds) -> OverviewUsage | InfrastructureDisabled:
        snapshot = await read_infrastructure(settings, ids)
        if isinstance(snapshot, InfrastructureDisabled):
            return snapshot
        membership = None
        resources = {}
        if settings.kubernetes_mode != "demo" and settings.prometheus_url:
            visible = {name for name in ids if user is None or user.can_read(name)}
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

    @api.get("/workspaces")
    def workspaces(user: Viewer) -> Workspaces:
        return Workspaces(
            items=[
                workspace
                for workspace in demo.WORKSPACES
                if user is None or user.can_read(workspace.project)
            ]
        )

    return api
