from fastapi import APIRouter, HTTPException

from ..schemas import (
    InfrastructureDisabled,
    InfrastructureSnapshot,
    InfrastructureSummary,
)
from ..services.allocation import read_infrastructure
from .dependencies import Context


def router(ctx: Context) -> APIRouter:
    api = APIRouter()
    settings = ctx.settings
    Viewer = ctx.viewer
    ProjectIds = ctx.project_ids_dependency

    @api.get("/infrastructure")
    async def infrastructure_snapshot(
        user: Viewer, ids: ProjectIds
    ) -> InfrastructureSnapshot | InfrastructureDisabled:
        if user is not None and not user.admin:
            raise HTTPException(403, "Administrator access is required.")
        return await read_infrastructure(settings, ids, detailed=True)

    @api.get("/infrastructure/summary")
    async def infrastructure_summary(ids: ProjectIds) -> InfrastructureSummary | InfrastructureDisabled:
        snapshot = await read_infrastructure(settings, ids)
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

    return api
