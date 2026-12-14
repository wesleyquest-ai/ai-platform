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


class PrometheusSample(BaseModel):
    metric: dict[str, str] = {}
    value: tuple[float, str]


class _Vector(BaseModel):
    resultType: Literal["vector"]
    result: list[PrometheusSample]


class _Response(BaseModel):
    status: Literal["success"]
    data: _Vector
    warnings: list[str] = []


def usage_queries(namespace: str) -> tuple[str, str]:
    cpu, memory = workload_usage_expressions(f"namespace={json.dumps(namespace)}")
    return f"sum({cpu})", f"sum({memory})"


def workload_usage_expressions(namespace_matcher: str, *, by_node: bool = False) -> tuple[str, str]:
    selector = (
        f'{namespace_matcher},job="kubelet",metrics_path="/metrics/cadvisor",'
        'pod!="",container!="",container!="POD"'
    )
    # Deduplicate repeated scrapes while preserving per-CPU series when present.
    labels = "namespace,node,pod,container" if by_node else "namespace,pod,container"
    cpu_rate = f"rate(container_cpu_usage_seconds_total{{{selector}}}[5m])"
    cpu = f"max by ({labels},cpu) ({cpu_rate})"
    memory = f"max by ({labels}) (container_memory_working_set_bytes{{{selector}}})"
    return cpu, memory


async def query_vector(client: httpx.AsyncClient, query: str, timestamp: float) -> list[PrometheusSample]:
    response = await client.get("api/v1/query", params={"query": query, "time": timestamp, "timeout": "3s"})
    response.raise_for_status()
    payload = _Response.model_validate_json(response.content)
    if payload.warnings:
        raise ValueError("Prometheus returned incomplete results")
    return payload.data.result


def sample_value(sample: PrometheusSample) -> float:
    value = float(sample.value[1])
    if not math.isfinite(value) or value < 0:
        raise ValueError("Invalid metric value")
    return value


async def _read_metric(client: httpx.AsyncClient, query: str, timestamp: float) -> UsageReading:
    try:
        samples = await query_vector(client, query, timestamp)
        if len(samples) > 1:
            raise ValueError("Unexpected Prometheus metric result")
        if not samples:
            return UsageReading(status="no_data")
        return UsageReading(status="available", value=sample_value(samples[0]))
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
