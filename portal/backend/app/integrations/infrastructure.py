import asyncio
from collections.abc import Iterable, Set
from datetime import UTC, datetime

import httpx
from pydantic import HttpUrl

from ..schemas import (
    ComputeResources,
    InfrastructureNode,
    InfrastructureSnapshot,
    InfrastructureUsageGroup,
    MembershipUsage,
    NamespaceUsage,
    UsageGroupName,
)
from .prometheus import PrometheusSample, query_vector, sample_value, workload_usage_expressions

CAPACITY_QUERY = 'max by (node,resource) (kube_node_status_capacity{node!="",resource=~"cpu|memory"})'
ALLOCATABLE_QUERY = 'max by (node,resource) (kube_node_status_allocatable{node!="",resource=~"cpu|memory"})'
READY_QUERY = 'max by (node) (kube_node_status_condition{node!="",condition="Ready",status="true"})'


def _index(samples: list[PrometheusSample], *labels: str) -> dict[tuple[str, ...], float]:
    indexed = {}
    for sample in samples:
        key = tuple(sample.metric.get(label, "") for label in labels)
        if not all(key) or key in indexed:
            raise ValueError("Unexpected Prometheus result labels")
        indexed[key] = sample_value(sample)
    return indexed


def _total(resources: Iterable[ComputeResources], *, require_all: bool = False) -> ComputeResources:
    rows = list(resources)

    def sum_metric(values: list[float | None]) -> float | None:
        available = [value for value in values if value is not None]
        if not available or (require_all and len(available) != len(values)):
            return None
        return sum(available)

    return ComputeResources(
        cpu_cores=sum_metric([row.cpu_cores for row in rows]),
        memory_bytes=sum_metric([row.memory_bytes for row in rows]),
    )


def _node_resources(readings: dict[tuple[str, ...], float], node: str) -> ComputeResources:
    return ComputeResources(
        cpu_cores=readings.get((node, "cpu")), memory_bytes=readings.get((node, "memory"))
    )


def _group_name(namespace: str, projects: Set[str], platform: Set[str]) -> UsageGroupName:
    if namespace == "kube-system":
        return "system"
    if namespace in projects:
        return "projects"
    if namespace in platform:
        return "platform"
    return "other"


async def read_snapshot(url: HttpUrl, projects: Set[str], platform: Set[str]) -> InfrastructureSnapshot:
    evaluated_at = datetime.now(UTC)
    timestamp = evaluated_at.timestamp()
    cpu, memory = workload_usage_expressions('namespace!=""')
    queries = (
        CAPACITY_QUERY,
        ALLOCATABLE_QUERY,
        READY_QUERY,
        f"sum by (namespace) ({cpu})",
        f"sum by (namespace) ({memory})",
    )
    async with httpx.AsyncClient(base_url=str(url).rstrip("/") + "/", timeout=5.0) as client:
        results = await asyncio.gather(
            *(query_vector(client, query, timestamp) for query in queries), return_exceptions=True
        )
        for result in results:
            if isinstance(result, BaseException):
                raise result
    capacity, allocatable, ready, cpu_usage, memory_usage = (
        _index(samples, *labels)
        for samples, labels in zip(
            results,
            (("node", "resource"), ("node", "resource"), ("node",), ("namespace",), ("namespace",)),
            strict=True,
        )
    )
    if any(value not in {0, 1} for value in ready.values()):
        raise ValueError("Unexpected Kubernetes node readiness value")
    node_names = sorted({name for name, *_ in capacity.keys() | allocatable.keys() | ready.keys()})
    nodes = [
        InfrastructureNode(
            name=name,
            ready=bool(ready[(name,)]) if (name,) in ready else None,
            allocatable=_node_resources(allocatable, name),
        )
        for name in node_names
    ]
    groups: dict[UsageGroupName, list[NamespaceUsage]] = {
        "platform": [],
        "projects": [],
        "system": [],
        "other": [],
    }
    namespaces = {name for (name,) in cpu_usage.keys() | memory_usage.keys()}
    for name in sorted(namespaces | projects | platform | {"kube-system"}):
        usage = ComputeResources(cpu_cores=cpu_usage.get((name,)), memory_bytes=memory_usage.get((name,)))
        groups[_group_name(name, projects, platform)].append(NamespaceUsage(namespace=name, usage=usage))

    usage_groups = [
        InfrastructureUsageGroup(
            name=name,
            usage=_total(namespace.usage for namespace in members),
            namespaces=members,
        )
        for name, members in groups.items()
    ]
    return InfrastructureSnapshot(
        evaluated_at=evaluated_at,
        capacity=_total((_node_resources(capacity, name) for name in node_names), require_all=True),
        allocatable=_total((node.allocatable for node in nodes), require_all=True),
        usage=_total(group.usage for group in usage_groups),
        nodes=nodes,
        usage_groups=usage_groups,
    )


async def membership_usage(
    snapshot: InfrastructureSnapshot, projects: Set[str], url: HttpUrl
) -> MembershipUsage:
    # Use the same evaluation time as the cluster totals. Select only the platform's
    # namespace-wide quota, never add overlapping scoped quotas.
    query = (
        'max by (namespace,resource,type) (kube_resourcequota{resourcequota="project-capacity",'
        'resource=~"limits[.]cpu|limits[.]memory|pods",type=~"hard|used"})'
    )
    async with httpx.AsyncClient(base_url=str(url).rstrip("/") + "/", timeout=5.0) as client:
        samples = await query_vector(client, query, snapshot.evaluated_at.timestamp())
    quotas = _index(samples, "namespace", "resource", "type")
    readings = {
        row.namespace: row.usage
        for group in snapshot.usage_groups
        if group.name == "projects"
        for row in group.namespaces
    }
    usage, limits = [], []
    for name in projects:
        reading = readings.get(name, ComputeResources())
        # Only infer zero when the quota confirms no active pods.
        if quotas.get((name, "pods", "used")) == 0:
            reading = ComputeResources(
                cpu_cores=reading.cpu_cores if reading.cpu_cores is not None else 0,
                memory_bytes=reading.memory_bytes if reading.memory_bytes is not None else 0,
            )
        usage.append(reading)
        limits.append(
            ComputeResources(
                cpu_cores=quotas.get((name, "limits.cpu", "hard")),
                memory_bytes=quotas.get((name, "limits.memory", "hard")),
            )
        )
    return MembershipUsage(
        project_count=len(projects),
        usage=_total(usage, require_all=True),
        limits=_total(limits, require_all=True),
    )
