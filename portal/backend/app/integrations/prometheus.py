import asyncio
import json
import logging
import math
from datetime import UTC, datetime
from typing import Literal

import httpx
from pydantic import BaseModel, HttpUrl

from ..core.schemas import ProjectUsage, UsageReading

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


def usage_queries(namespace: str | None, *, pod: str | None = None) -> tuple[str, str]:
    matcher = 'namespace!=""' if namespace is None else f"namespace={json.dumps(namespace)}"
    if pod:
        matcher += f',pod={json.dumps(pod)},container="editor"'
    cpu, memory = workload_usage_expressions(matcher, by_node=namespace is None)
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


async def read_usage(url: HttpUrl | None, namespace: str, *, pod: str | None = None) -> ProjectUsage:
    if url is None:
        return ProjectUsage(
            cpu_cores=UsageReading(status="not_configured"),
            memory_bytes=UsageReading(status="not_configured"),
        )

    evaluated_at = datetime.now(UTC)
    timestamp = evaluated_at.timestamp()
    cpu_query, memory_query = usage_queries(namespace, pod=pod)
    async with httpx.AsyncClient(base_url=str(url).rstrip("/") + "/", timeout=5.0) as client:
        cpu, memory = await asyncio.gather(
            _read_metric(client, cpu_query, timestamp),
            _read_metric(client, memory_query, timestamp),
        )
    return ProjectUsage(evaluated_at=evaluated_at, cpu_cores=cpu, memory_bytes=memory)


class RangeSeries(BaseModel):
    metric: dict[str, str] = {}
    values: list[tuple[int, float]]


class _Matrix(BaseModel):
    resultType: Literal["matrix"]
    result: list[RangeSeries]


class _RangeResponse(BaseModel):
    status: Literal["success"]
    data: _Matrix
    warnings: list[str] = []


class HistoryPoint(BaseModel):
    time: int
    cpu: float | None
    memory: float | None


WINDOWS = {"1h": (3600, 60), "6h": (21600, 300), "24h": (86400, 900), "7d": (604800, 3600)}


async def query_range(
    client: httpx.AsyncClient, query: str, start: int, end: int, step: int
) -> list[RangeSeries]:
    response = await client.get(
        "api/v1/query_range",
        params={
            "query": query,
            "start": start,
            "end": end,
            "step": step,
            "timeout": "8s",
        },
    )
    response.raise_for_status()
    payload = _RangeResponse.model_validate_json(response.content)
    if payload.warnings:
        raise ValueError("Incomplete range")
    return payload.data.result


async def read_history(url: HttpUrl, namespace: str | None, window: str) -> list[HistoryPoint]:
    duration, step = WINDOWS[window]
    end = int(datetime.now(UTC).timestamp()) // step * step
    start = end - duration

    async def series(query: str) -> dict[int, float]:
        results = await query_range(client, query, start, end, step)
        if len(results) > 1:
            raise ValueError("Incomplete range")
        if not results:
            return {}
        return {t: v for t, v in results[0].values if math.isfinite(v) and v >= 0}

    async with httpx.AsyncClient(base_url=str(url).rstrip("/") + "/", timeout=10) as client:
        cpu, memory = await asyncio.gather(*(series(q) for q in usage_queries(namespace)))
    return [HistoryPoint(time=t, cpu=cpu.get(t), memory=memory.get(t)) for t in range(start, end + 1, step)]


class PodMetrics(BaseModel):
    cpu: float | None = None
    memory: float | None = None


async def read_pod_metrics(url: HttpUrl, namespace: str) -> dict[str, PodMetrics]:
    queries = workload_usage_expressions(f"namespace={json.dumps(namespace)}")
    timestamp = datetime.now(UTC).timestamp()
    async with httpx.AsyncClient(base_url=str(url).rstrip("/") + "/", timeout=5) as client:
        results = await asyncio.gather(
            *(query_vector(client, f"sum by (pod) ({query})", timestamp) for query in queries)
        )
    pods: dict[str, PodMetrics] = {}
    for key, samples in zip(("cpu", "memory"), results, strict=True):
        for sample in samples:
            if name := sample.metric.get("pod"):
                setattr(pods.setdefault(name, PodMetrics()), key, sample_value(sample))
    return pods
