from typing import Literal

import httpx
from fastapi import APIRouter, HTTPException, Query
from kubernetes.client.exceptions import ApiException
from urllib3.exceptions import HTTPError

from ..core.schemas import (
    InfrastructureDisabled,
    InfrastructureSnapshot,
    InfrastructureSummary,
    ServiceHistory,
)
from ..integrations import deployments, nfs_usage
from ..integrations.platform_services import read_history
from ..services.allocation import placement, project_namespaces, read_infrastructure
from ..services.portal_status import PortalStatus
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
        snapshot = await read_infrastructure(settings, ids, detailed=True)
        if isinstance(snapshot, InfrastructureSnapshot):
            snapshot.grafana_namespace_dashboard = settings.grafana_namespace_dashboard
        return snapshot

    @api.get("/infrastructure/health")
    async def health(user: Viewer, ids: ProjectIds):
        if user is not None and not user.admin:
            raise HTTPException(403, "Administrator access is required.")
        snapshot = await read_infrastructure(settings, ids, detailed=True, health_only=True)
        if isinstance(snapshot, InfrastructureDisabled):
            return snapshot
        platform = next(group for group in snapshot.usage_groups if group.name == "platform")
        services = [
            dict(namespace=row.namespace, service=row.service, status=row.service_status)
            for row in platform.namespaces
        ]
        return dict(
            status="live",
            running_pods=snapshot.running_pods,
            services=services,
            nodes=[
                node.model_dump(include={"ready", "memory_pressure", "disk_pressure"})
                for node in snapshot.nodes
            ],
        )

    @api.get("/infrastructure/placement")
    async def preview(
        user: Viewer,
        cpu: int = Query(ge=100, le=128000),
        memory: int = Query(ge=256, le=1048576),
        gpu: int = Query(default=0, ge=0, le=16),
    ):
        ctx.require_operator(user)
        return {"nodes": await placement(settings, cpu, memory, gpu)}

    status = PortalStatus(ctx)

    @api.get("/infrastructure/services/portal")
    async def portal_status(user: Viewer):
        ctx.require_operator(user)
        if not settings.infrastructure_enabled:
            raise HTTPException(404, "Infrastructure disabled.")
        return await status.read()

    @api.get("/infrastructure/services/gitops")
    def service_sync(user: Viewer):
        ctx.require_operator(user)
        if not settings.infrastructure_enabled or settings.kubernetes_mode == "demo":
            raise HTTPException(404, "Platform synchronization unavailable.")
        try:
            return deployments.platform_sync(settings)
        except (ApiException, HTTPError) as exc:
            raise HTTPException(503, "GitOps status unavailable.") from exc

    @api.get("/infrastructure/storage")
    async def storage(user: Viewer):
        if not user or not user.admin:
            raise HTTPException(403, "Administrator access is required.")
        if not settings.infrastructure_enabled:
            return {}
        return await nfs_usage.read(settings.prometheus_url)

    @api.get("/infrastructure/storage/history")
    async def storage_history(user: Viewer, window: Literal["1h", "6h", "24h", "7d"] = "1h"):
        if not user or not user.admin:
            raise HTTPException(403, "Administrator access is required.")
        if not settings.infrastructure_enabled or not settings.prometheus_url:
            return {}
        try:
            return await nfs_usage.history(settings.prometheus_url, window)
        except (httpx.HTTPError, ValueError) as exc:
            raise HTTPException(503, "NFS history unavailable. Check the usage collector.") from exc

    @api.get("/infrastructure/services/history")
    async def service_history(user: Viewer, ids: ProjectIds) -> ServiceHistory:
        if user is not None and not user.admin:
            raise HTTPException(403, "Administrator access is required.")
        if not settings.infrastructure_enabled or not settings.prometheus_url:
            raise HTTPException(503, "Service history is unavailable.")
        try:
            return await read_history(
                settings.prometheus_url,
                settings.infrastructure_platform_namespaces,
                project_namespaces(settings, ids),
            )
        except (httpx.HTTPError, ValueError) as exc:
            raise HTTPException(503, "Service history is temporarily unavailable.") from exc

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
