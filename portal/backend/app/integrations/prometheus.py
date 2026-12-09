import asyncio
import json
import logging
import math
from datetime import UTC, datetime
from typing import Literal

import httpx
from pydantic import BaseModel, HttpUrl

from ..schemas import ProjectUsage, UsageReading

logger = logging.getLogger(__name__)


class _Sample(BaseModel):
    value: tuple[float, str]


class _Vector(BaseModel):
    resultType: Literal["vector"]
    result: list[_Sample]


class _Response(BaseModel):
    status: Literal["success"]
    data: _Vector
    warnings: list[str] = []


def usage_queries(namespace: str) -> tuple[str, str]:
    selector = (
        f'namespace={json.dumps(namespace)},job="kubelet",metrics_path="/metrics/cadvisor",'
        'pod!="",container!="",container!="POD"'
    )
    # Deduplicate repeated scrapes while preserving per-CPU series when present.
    cpu_rate = f"rate(container_cpu_usage_seconds_total{{{selector}}}[5m])"
    cpu = f"sum(max by (namespace,pod,container,cpu) ({cpu_rate}))"
    memory = f"sum(max by (namespace,pod,container) (container_memory_working_set_bytes{{{selector}}}))"
    return cpu, memory


async def _read_metric(client: httpx.AsyncClient, query: str, timestamp: float) -> UsageReading:
    try:
        response = await client.get(
            "api/v1/query", params={"query": query, "time": timestamp, "timeout": "3s"}
        )
        response.raise_for_status()
        payload = _Response.model_validate_json(response.content)
        if payload.warnings or len(payload.data.result) > 1:
            raise ValueError("Unexpected Prometheus metric result")
        if not payload.data.result:
            return UsageReading(status="no_data")
        value = float(payload.data.result[0].value[1])
        if not math.isfinite(value) or value < 0:
            raise ValueError("Invalid metric value")
        return UsageReading(status="available", value=value)
    except (httpx.HTTPError, ValueError) as exc:
        logger.warning("Prometheus usage query failed (%s)", type(exc).__name__)
        return UsageReading(status="unavailable")


async def read_usage(url: HttpUrl | None, namespace: str) -> ProjectUsage:
    if url is None:
        return ProjectUsage(
            cpu_cores=UsageReading(status="not_configured"),
            memory_bytes=UsageReading(status="not_configured"),
        )

    evaluated_at = datetime.now(UTC)
    timestamp = evaluated_at.timestamp()
    cpu_query, memory_query = usage_queries(namespace)
    async with httpx.AsyncClient(base_url=str(url).rstrip("/") + "/", timeout=5.0) as client:
        cpu, memory = await asyncio.gather(
            _read_metric(client, cpu_query, timestamp),
            _read_metric(client, memory_query, timestamp),
        )
    return ProjectUsage(evaluated_at=evaluated_at, cpu_cores=cpu, memory_bytes=memory)
