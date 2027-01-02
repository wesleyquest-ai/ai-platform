import asyncio
import logging
from math import ceil

import httpx
from fastapi import HTTPException
from kubernetes.client.exceptions import ApiException
from kubernetes.config import ConfigException
from urllib3.exceptions import HTTPError

from .. import catalog
from ..core.config import Settings
from ..core.schemas import (
    InfrastructureDisabled,
    InfrastructureSnapshot,
)
from ..integrations import infrastructure, kubernetes
from ..quota import FIELDS, check_minimum, minimums
from ..rendering.project_renderer import development_namespace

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


async def placement(settings: Settings, cpu: int, memory: int, gpu: int):
    capacity = await read_capacity(settings)
    try:
        requests = (
            await infrastructure.scheduled_requests(settings.prometheus_url)
            if settings.prometheus_url
            else {}
        )
    except (HTTPException, httpx.HTTPError, ValueError):
        requests = {}
    rows = []
    for node in capacity.nodes:
        used = requests.get(node.name)
        total = node.allocatable
        reasons = []
        if node.ready is False or node.cordoned or node.blocked:
            reasons.append("Unavailable")
        if node.architecture != settings.workspace_architecture:
            reasons.append("Architecture")
        if total.gpu < gpu:
            reasons.append("GPU")
        unknown = (
            node.ready is None
            or node.cordoned is None
            or used is None
            or total.cpu_cores is None
            or total.memory_bytes is None
            or used.cpu_cores is None
            or used.memory_bytes is None
        )
        cores = ram = free_gpu = None
        if not unknown:
            cores = round(total.cpu_cores - used.cpu_cores, 9)
            ram = total.memory_bytes - used.memory_bytes
            free_gpu = total.gpu - used.gpu
            if round(cores * 1000, 6) < cpu:
                reasons.append("CPU")
            if ram < memory * 2**20:
                reasons.append("Memory")
            if gpu and free_gpu < gpu and "GPU" not in reasons:
                reasons.append("GPU")
        rows.append(
            dict(
                name=node.name,
                cpu=cores,
                memory=ram,
                gpu=free_gpu,
                total_gpu=total.gpu,
                fits=False if reasons else None if unknown else True,
                reasons=reasons,
            )
        )
    return rows


async def workspace_fit(settings: Settings, cpu: int, memory: int, gpu: int = 0) -> bool | None:
    """Only administrators receive node names and per-node estimates."""
    if not settings.infrastructure_enabled or not settings.prometheus_url:
        return None
    try:
        rows = await placement(settings, cpu, memory, gpu)
    except (HTTPException, httpx.HTTPError, ValueError):
        return None
    if any(r["fits"] for r in rows):
        return True
    return None if not rows or any(r["fits"] is None for r in rows) else False


def project_namespaces(settings, ids):
    if not settings.projects_file:
        return ids
    definitions = catalog.read(settings.projects_file)
    return {development_namespace(key) for key in ids} | {
        key + "-prod" for key in ids if key in definitions and definitions[key].production
    }


async def read_infrastructure(
    settings: Settings, ids: set[str], *, detailed: bool = False, health_only: bool = False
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
            project_namespaces(settings, ids),
            settings.infrastructure_platform_namespaces,
            detailed=detailed,
            health_only=health_only,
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
            namespace,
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
    await check_environment(
        previous.development,
        project.development,
        previous.storageQuota,
        project.storageQuota,
        development_namespace(project.id),
        settings,
    )
    if previous.production and project.production:
        await check_environment(
            previous.production,
            project.production,
            previous.production.storageQuota,
            project.production.storageQuota,
            project.id + "-prod",
            settings,
        )


async def check_environment(before, after, old, target, ns, settings):
    if target and (not old or target.requestsGi < old.requestsGi):
        try:
            count, size = await asyncio.to_thread(
                kubernetes.pvc_requests,
                ns,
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
    reduced = [key for key, (field, _) in FIELDS.items() if getattr(before, field) > getattr(after, field)]
    if reduced:
        minimum = await allocated(settings, ns, reduced)
        check_minimum(after, minimum, "current Kubernetes quota usage")
