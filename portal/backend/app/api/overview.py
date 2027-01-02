import logging
from typing import Literal

import httpx
from fastapi import APIRouter, HTTPException

from .. import demo
from ..core.schemas import (
    Activities,
    InfrastructureDisabled,
    OverviewUsage,
    Resources,
    Services,
    Summary,
    Workspaces,
)
from ..integrations import infrastructure, prometheus
from ..rendering.project_renderer import development_namespace
from ..services.allocation import read_infrastructure
from . import workspaces as workspace_api
from .dependencies import Context

logger = logging.getLogger(__name__)


def router(ctx: Context) -> APIRouter:
    api = APIRouter()
    settings = ctx.settings
    Viewer = ctx.viewer
    ProjectIds = ctx.project_ids_dependency

    def demo_only():
        if settings.kubernetes_mode != "demo":
            raise HTTPException(404, "Demo data is disabled.")

    @api.get("/overview/summary")
    def summary(user: Viewer) -> Summary:
        demo_only()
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
        demo_only()
        return Resources(items=demo.RESOURCES, trend=demo.TREND)

    @api.get("/overview/services")
    def services() -> Services:
        demo_only()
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
        demo_only()
        return Activities(
            items=[
                activity for activity in demo.ACTIVITIES if user is None or user.can_read(activity.project)
            ]
        )

    @api.get("/overview/history")
    async def cluster_history(
        user: Viewer, window: Literal["1h", "6h", "24h", "7d"] = "1h"
    ) -> list[prometheus.HistoryPoint]:
        if (
            settings.kubernetes_mode == "demo"
            or not settings.infrastructure_enabled
            or not settings.prometheus_url
        ):
            raise HTTPException(503, "Cluster history is disabled.")
        try:
            return await prometheus.read_history(settings.prometheus_url, None, window)
        except (httpx.HTTPError, ValueError) as exc:
            raise HTTPException(503, "Cluster history is unavailable.") from exc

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
                    mapping = {
                        development_namespace(k) if settings.projects_file else k: k for k in visible
                    }
                    readings = await infrastructure.project_resources(
                        snapshot, set(mapping), settings.prometheus_url
                    )
                    resources = {mapping[ns]: value for ns, value in readings.items()}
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

    @api.get("/workspaces/mine")
    def personal_workspaces(user: Viewer):
        if not user:
            raise HTTPException(401, "Sign in to view workspaces.")
        if not ctx.settings.workspace_enabled:
            return {"enabled": False, "projects": {}}
        owner = workspace_api.identity(ctx.auth.issuer, user.id)
        projects = {}
        for key in sorted(ctx.definitions()):
            if user.roles.get(key) not in workspace_api.ROLES or not user.can_read(key):
                continue
            try:
                with workspace_api.connect(ctx, key, owner) as workspace:
                    projects[key] = workspace.list()
            except HTTPException as exc:
                if exc.status_code != 503:
                    raise
                projects[key] = None
        return {"enabled": True, "projects": projects}

    @api.get("/workspaces")
    def workspaces(user: Viewer) -> Workspaces:
        demo_only()
        return Workspaces(
            items=[
                workspace
                for workspace in demo.WORKSPACES
                if user is None or user.can_read(workspace.project)
            ]
        )

    return api
