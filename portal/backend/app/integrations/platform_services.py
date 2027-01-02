"""Discover labelled platform namespaces and sample the last hour at five-minute intervals."""

import asyncio
import json
import re
import time
from collections.abc import Set
from math import isfinite

import httpx
from pydantic import HttpUrl

from ..core.schemas import ServiceHistory, ServicePoint
from .prometheus import PrometheusSample, query_range, query_vector, workload_usage_expressions

SERVICE_LABEL = "label_platform_ai_platform_io_service"
LABEL_QUERY = (
    f"max by (namespace,{SERVICE_LABEL}) (kube_namespace_labels{{"
    f'label_platform_ai_platform_io_type="platform",{SERVICE_LABEL}!=""}})'
)


def service_labels(samples: list[PrometheusSample]) -> dict[str, str]:
    return {
        row.metric["namespace"]: row.metric[SERVICE_LABEL]
        for row in samples
        if row.metric.get("namespace") and row.metric.get(SERVICE_LABEL)
    }


def namespace_selector(names: Set[str]) -> str:
    return "namespace=~" + json.dumps("|".join(re.escape(name) for name in sorted(names)))


def scoped_pod_query(query: str, configured: Set[str]) -> str:
    # Keep per-pod series for tenant workloads out of the response from Prometheus.
    scope = LABEL_QUERY
    if configured:
        scope += f" or kube_namespace_created{{{namespace_selector(configured)}}}"
    return f"({query}) and on(namespace) ({scope})"


async def read_history(url: HttpUrl, configured: Set[str], projects: Set[str]) -> ServiceHistory:
    step = 300
    end = int(time.time()) // step * step
    start = end - 3600
    async with httpx.AsyncClient(base_url=str(url).rstrip("/") + "/", timeout=10) as client:
        labels = service_labels(await query_vector(client, LABEL_QUERY, time.time()))
        names = (configured | labels.keys()) - projects - {"kube-system"}
        if not names:
            return ServiceHistory(namespaces={})
        cpu, memory = workload_usage_expressions(namespace_selector(names))

        results = await asyncio.gather(
            *(
                query_range(client, f"sum by (namespace) ({metric})", start, end, step)
                for metric in (cpu, memory)
            )
        )
    rows = {name: {t: ServicePoint(timestamp=t) for t in range(start, end + 1, step)} for name in names}
    for field, values in zip(("cpu_cores", "memory_bytes"), results, strict=True):
        for item in values:
            ns = item.metric.get("namespace")
            if ns not in rows:
                continue
            for t, value in item.values:
                if t in rows[ns] and isfinite(value) and value >= 0:
                    setattr(rows[ns][t], field, value)
    return ServiceHistory(namespaces={name: list(points.values()) for name, points in rows.items()})
