import asyncio
import logging
from math import ceil

import httpx
from fastapi import HTTPException
from kubernetes.client.exceptions import ApiException
from kubernetes.config import ConfigException
from urllib3.exceptions import HTTPError

from .. import catalog
from ..config import Settings
from ..integrations import infrastructure, kubernetes
from ..project_renderer import development_namespace
from ..quota import FIELDS, check_minimum, minimums
from ..schemas import (
    InfrastructureDisabled,
    InfrastructureSnapshot,
)

logger = logging.getLogger(__name__)


async def read_capacity(settings: Settings) -> InfrastructureSnapshot:
    if not settings.infrastructure_enabled or settings.kubernetes_mode == "demo":
        raise HTTPException(503, "Live Kubernetes capacity is required.")
    try:
        nodes = await asyncio.to_thread(
            kubernetes.list_nodes, settings.kubernetes_mode, settings.kubeconfig
        )
        if not nodes:
            raise ValueError("Empty Kubernetes node list")
        return infrastructure.capacity_snapshot(nodes)
    except (ApiException, ConfigException, HTTPError, OSError, ValueError, ArithmeticError) as exc:
        logger.warning("Kubernetes node list failed (%s)", type(exc).__name__)
        raise HTTPException(503, "Cannot verify Kubernetes nodes. Check list nodes permission.") from exc


async def read_infrastructure(
    settings: Settings, ids: set[str], *, detailed: bool = False
) -> InfrastructureSnapshot | InfrastructureDisabled:
    if not settings.infrastructure_enabled:
        return InfrastructureDisabled()
    capacity = await read_capacity(settings) if settings.kubernetes_mode != "demo" else None
    if settings.prometheus_url is None:
        if capacity:
            return capacity
        raise HTTPException(status_code=503, detail="Prometheus is not configured.")
    try:
        return await infrastructure.read_snapshot(
            settings.prometheus_url,
            {development_namespace(key) for key in ids} if settings.projects_file else ids,
            settings.infrastructure_platform_namespaces,
            detailed=detailed,
            inventory_nodes=capacity.nodes if capacity else None,
        )
    except (httpx.HTTPError, ValueError) as exc:
        logger.warning("Infrastructure metrics query failed (%s)", type(exc).__name__)
        if capacity:
            return capacity
        raise HTTPException(
            status_code=503, detail="Infrastructure metrics are temporarily unavailable."
        ) from exc


async def allocated(settings: Settings, namespace: str, keys) -> dict[str, int]:
    try:
        used = await asyncio.to_thread(
            kubernetes.quota_used,
            development_namespace(namespace),
            settings.kubernetes_mode,
            settings.kubeconfig,
        )
        return minimums(used, keys)
    except (
        ApiException,
        HTTPError,
        OSError,
        ConfigException,
        KeyError,
        ValueError,
        TypeError,
        ArithmeticError,
    ) as exc:
        raise HTTPException(
            503, "Cannot verify current project quota usage. Retry after synchronization."
        ) from exc


async def check_reduction(previous: catalog.Definition, project: catalog.Definition, settings: Settings):
    target = project.storageQuota
    old = previous.storageQuota
    if target and (not old or target.requestsGi < old.requestsGi):
        try:
            count, size = await asyncio.to_thread(
                kubernetes.pvc_requests,
                development_namespace(project.id),
                settings.kubernetes_mode,
                settings.kubeconfig,
            )
        except (
            ApiException,
            HTTPError,
            OSError,
            ConfigException,
            KeyError,
            AttributeError,
            ValueError,
            TypeError,
            ArithmeticError,
        ) as exc:
            raise HTTPException(503, "Cannot verify current PVC requests. Try again.") from exc
        if count > target.claims:
            raise HTTPException(422, f"Already using {count} PVCs. Set a custom PVC count through GitOps.")
        if size > target.requestsGi * 2**30:
            raise HTTPException(422, f"Existing PVCs require at least {ceil(size / 2**30)} GiB.")
    reduced = [
        key
        for key, (field, _) in FIELDS.items()
        if getattr(previous.development, field) > getattr(project.development, field)
    ]
    if reduced:
        minimum = await allocated(settings, project.id, reduced)
        check_minimum(project.development, minimum, "current Kubernetes quota usage")
