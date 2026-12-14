import asyncio
import logging

import httpx
from fastapi import HTTPException
from kubernetes.client.exceptions import ApiException
from kubernetes.config import ConfigException
from urllib3.exceptions import HTTPError

from .. import catalog
from ..config import Settings
from ..integrations import infrastructure, kubernetes
from ..quota import FIELDS, check_minimum, minimums
from ..schemas import (
    InfrastructureDisabled,
    InfrastructureSnapshot,
)

logger = logging.getLogger(__name__)


async def read_infrastructure(
    settings: Settings, ids: set[str], *, detailed: bool = False
) -> InfrastructureSnapshot | InfrastructureDisabled:
    if not settings.infrastructure_enabled:
        return InfrastructureDisabled()
    if settings.prometheus_url is None:
        raise HTTPException(status_code=503, detail="Prometheus is not configured.")
    try:
        return await infrastructure.read_snapshot(
            settings.prometheus_url,
            ids,
            settings.infrastructure_platform_namespaces,
            detailed=detailed,
        )
    except (httpx.HTTPError, ValueError) as exc:
        logger.warning("Infrastructure metrics query failed (%s)", type(exc).__name__)
        raise HTTPException(
            status_code=503, detail="Infrastructure metrics are temporarily unavailable."
        ) from exc


async def allocated(settings: Settings, namespace: str, keys) -> dict[str, int]:
    try:
        used = await asyncio.to_thread(
            kubernetes.quota_used, namespace, settings.kubernetes_mode, settings.kubeconfig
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
    reduced = [
        key
        for key, (field, _) in FIELDS.items()
        if getattr(previous.development, field) > getattr(project.development, field)
    ]
    if reduced:
        minimum = await allocated(settings, project.id, reduced)
        check_minimum(project.development, minimum, "current Kubernetes quota usage")
