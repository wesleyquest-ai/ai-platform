import asyncio
import logging
from collections.abc import Iterable, Set
from datetime import UTC, datetime

import httpx
from pydantic import HttpUrl

from ..core.schemas import (
    ComputeResources,
    InfrastructureNode,
    InfrastructureSnapshot,
    InfrastructureUsageGroup,
    MembershipUsage,
    NamespaceUsage,
    ProjectResources,
    ServicePod,
    UsageGroupName,
)
from .platform_services import LABEL_QUERY, scoped_pod_query, service_labels
from .prometheus import PrometheusSample, query_vector, sample_value, workload_usage_expressions

CAPACITY_QUERY = 'max by (node,resource) (kube_node_status_capacity{node!="",resource=~"cpu|memory"})'
ALLOCATABLE_QUERY = (
    'max by (node,resource) (kube_node_status_allocatable{node!="",resource=~"cpu|memory|pods"})'
)
CORDON_QUERY = 'max by (node) (kube_node_spec_unschedulable{node!=""})'
READY_QUERY = 'min by (node) (kube_node_status_condition{node!="",condition="Ready",status="true"})'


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
    if namespace in {"kube-system", "kube-public", "kube-node-lease"}:
        return "system"
    if namespace in projects:
        return "projects"
    if namespace in platform:
        return "platform"
    return "other"


def _allocation_query(kind: str, *, gpu=False) -> str:
    resources = "cpu|memory|nvidia_com_gpu" if gpu else "cpu|memory"
    # Sum only scheduled, non-terminal regular containers. Deduplicate HA scrapes first.
    return (
        "sum by (node,namespace,resource) ("
        f"max by (node,namespace,pod,uid,container,resource) (kube_pod_container_resource_{kind}"
        f'{{node!="",resource=~"{resources}"}}) '
        'and on (namespace,pod,uid) (kube_pod_status_phase{phase=~"Running|Pending|Unknown"} == 1))'
    )


def _host_query(expr: str) -> str:
    # Node exporter instances are endpoints, not Kubernetes node names.
    return (
        f"max by (nodename) (({expr}) * on (job,instance) group_left(nodename) "
        'max by (job,instance,nodename) (node_uname_info{nodename!=""}))'
    )


DETAIL_QUERIES = {
    "pending_reasons": (
        "count by (namespace,reason) (max by (namespace,pod,uid,reason) ("
        '((kube_pod_container_status_waiting_reason{reason!=""} == 1) or '
        'label_replace(kube_pod_status_unschedulable == 1, "reason", "Unschedulable", "pod", ".*")) '
        'and on(namespace,pod,uid) (kube_pod_status_phase{phase="Pending"} == 1)))',
        ("namespace", "reason"),
    ),
    "active_pods": (
        'max by (namespace,pod,uid,phase) (kube_pod_status_phase{phase=~"Running|Pending|Unknown"}) == 1',
        ("namespace", "pod", "uid", "phase"),
    ),
    "images": (
        'max by (namespace,pod,uid,image) (kube_pod_container_info{image!=""})',
        ("namespace", "pod", "uid", "image"),
    ),
    "restarts": (
        "sum by (namespace,pod,uid) (max by (namespace,pod,uid,container) "
        "(kube_pod_container_status_restarts_total))",
        ("namespace", "pod", "uid"),
    ),
    "pod_ready": (
        'min by (namespace,pod,uid) (kube_pod_status_ready{condition="true"})',
        ("namespace", "pod", "uid"),
    ),
    "requests": (_allocation_query("requests"), ("node", "namespace", "resource")),
    "limits": (_allocation_query("limits"), ("node", "namespace", "resource")),
    "host_cpu": (
        _host_query(
            'sum by (job,instance) (clamp_min(1 - rate(node_cpu_seconds_total{mode="idle"}[5m]), 0))'
        ),
        ("nodename",),
    ),
    "host_memory": (
        _host_query("node_memory_MemTotal_bytes - node_memory_MemAvailable_bytes"),
        ("nodename",),
    ),
    "pressure": (
        'max by (node,condition) (kube_node_status_condition{condition=~"MemoryPressure|DiskPressure",'
        'status="true"}) unless on (node,condition) (kube_node_status_condition{status="unknown"} == 1)',
        ("node", "condition"),
    ),
    "namespaces": ("max by (namespace) (kube_namespace_created)", ("namespace",)),
    "pods": (
        "sum by (namespace,phase) (max by (namespace,pod,uid,phase) "
        '(kube_pod_status_phase{phase=~"Running|Pending|Unknown"}))',
        ("namespace", "phase"),
    ),
}


def _allocations(values: dict, axis: int) -> dict[str, ComputeResources]:
    totals: dict[str, ComputeResources] = {}
    for (node, namespace, resource), value in values.items():
        row = totals.setdefault((node, namespace)[axis], ComputeResources())
        if resource == "cpu":
            row.cpu_cores = (row.cpu_cores or 0) + value
        elif resource == "nvidia_com_gpu":
            row.gpu += value
        elif resource == "memory":
            row.memory_bytes = (row.memory_bytes or 0) + value
    return totals


async def scheduled_requests(url: HttpUrl) -> dict[str, ComputeResources]:
    """Read only the request series needed for the workspace preview."""
    expression, labels = _allocation_query("requests", gpu=True), DETAIL_QUERIES["requests"][1]
    async with httpx.AsyncClient(base_url=str(url).rstrip("/") + "/", timeout=5.0) as client:
        samples = await query_vector(client, expression, datetime.now(UTC).timestamp())
    return _allocations(_index(samples, *labels), 0)


def capacity_snapshot(nodes: list[InfrastructureNode]) -> InfrastructureSnapshot:
    return InfrastructureSnapshot(
        evaluated_at=datetime.now(UTC),
        nodes=nodes,
        capacity=_total((n.capacity for n in nodes), require_all=True),
        allocatable=_total((n.allocatable for n in nodes), require_all=True),
        usage=ComputeResources(),
        usage_groups=[
            InfrastructureUsageGroup(name=key, usage=ComputeResources(), namespaces=[])
            for key in ("platform", "projects", "system", "other")
        ],
        metrics_available=False,
    )


async def read_snapshot(
    url: HttpUrl,
    projects: Set[str],
    platform: Set[str],
    *,
    detailed: bool = False,
    health_only: bool = False,
    inventory_nodes: list[InfrastructureNode] | None = None,
) -> InfrastructureSnapshot:
    evaluated_at = datetime.now(UTC)
    timestamp = evaluated_at.timestamp()
    usage_fields = () if health_only else ("cpu_cores", "memory_bytes")
    queries: tuple[str, ...] = ()
    if usage_fields:
        cpu, memory = workload_usage_expressions('namespace!=""', by_node=detailed)
        scope = "namespace,node" if detailed else "namespace"
        queries = (f"sum by ({scope}) ({cpu})", f"sum by ({scope}) ({memory})")
    if inventory_nodes is None:  # Prometheus-only demo
        queries += (CAPACITY_QUERY, ALLOCATABLE_QUERY, READY_QUERY, CORDON_QUERY)
    required = len(queries)
    queries += (LABEL_QUERY,)
    details = {
        key: value
        for key, value in DETAIL_QUERIES.items()
        if not health_only or key in {"active_pods", "pod_ready", "pressure", "pods", "namespaces"}
    }
    if detailed:
        queries += tuple(
            scoped_pod_query(query, platform)
            if key in {"active_pods", "pod_ready", "images", "restarts"}
            else query
            for key, (query, _) in details.items()
        )
    async with httpx.AsyncClient(base_url=str(url).rstrip("/") + "/", timeout=5.0) as client:
        results = await asyncio.gather(
            *(query_vector(client, query, timestamp) for query in queries), return_exceptions=True
        )
    for result in results[:required]:
        if isinstance(result, BaseException):
            raise result
    if inventory_nodes is None:
        node_values = results[len(usage_fields) : required]
        capacity = _index(node_values[0], "node", "resource")
        allocatable = _index(node_values[1], "node", "resource")
        ready = _index(node_values[2], "node")
        cordoned = _index(node_values[3], "node")
        if any(value not in {0, 1} for value in (*ready.values(), *cordoned.values())):
            raise ValueError("Invalid node condition")
        names = sorted(
            {name for name, *_ in capacity.keys() | allocatable.keys() | ready.keys() | cordoned.keys()}
        )
        inventory_nodes = [
            InfrastructureNode(
                name=name,
                ready=bool(ready[(name,)]) if (name,) in ready else None,
                cordoned=bool(cordoned[(name,)]) if (name,) in cordoned else None,
                capacity=_node_resources(capacity, name),
                allocatable=_node_resources(allocatable, name),
                allocatable_pods=allocatable.get((name, "pods")),
            )
            for name in names
        ]
    discovery = results[required]
    labels = {} if isinstance(discovery, BaseException) else service_labels(discovery)
    platform = platform | labels.keys()
    pod_query_ok = False
    extra = {key: {} for key in DETAIL_QUERIES}
    if detailed:
        for (key, (_, dimensions)), result in zip(details.items(), results[required + 1 :], strict=True):
            try:
                if isinstance(result, BaseException):
                    raise result
                extra[key] = _index(result, *dimensions)
                if key == "active_pods":
                    pod_query_ok = True
            except (ValueError, httpx.HTTPError) as exc:
                logging.getLogger(__name__).warning("Missing %s metrics (%s)", key, type(exc).__name__)

    by_namespace: dict[str, list[ComputeResources]] = {}
    by_node: dict[str, dict[str, list[ComputeResources]]] = {}
    for samples, field in zip(results[: len(usage_fields)], usage_fields, strict=True):
        for sample in samples:
            namespace = sample.metric.get("namespace")
            if not namespace:
                raise ValueError("Missing namespace")
            reading = ComputeResources(**{field: sample_value(sample)})
            by_namespace.setdefault(namespace, []).append(reading)
            if node := sample.metric.get("node"):
                by_node.setdefault(node, {}).setdefault(namespace, []).append(reading)

    requests, limits = (_allocations(extra[key], 0) for key in ("requests", "limits"))
    ns_requests, ns_limits = (_allocations(extra[key], 1) for key in ("requests", "limits"))
    per_node: dict[str, dict] = {}
    for key, value in extra["requests"].items():
        per_node.setdefault(key[0], {})[key] = value
    nodes = []
    for node in inventory_nodes:
        name = node.name
        usage = {ns: _total(values) for ns, values in by_node.get(name, {}).items()}
        nodes.append(
            InfrastructureNode.model_validate(
                {
                    **node.model_dump(),
                    "namespace_requests": _allocations(per_node.get(name, {}), 1),
                    "requests": requests.get(name, ComputeResources()),
                    "limits": limits.get(name, ComputeResources()),
                    "usage": _total(usage.values()),
                    "namespace_usage": usage,
                    "host_usage": ComputeResources(
                        cpu_cores=extra["host_cpu"].get((name,)),
                        memory_bytes=extra["host_memory"].get((name,)),
                    ),
                    "memory_pressure": extra["pressure"].get((name, "MemoryPressure")),
                    "disk_pressure": extra["pressure"].get((name, "DiskPressure")),
                }
            )
        )
    groups: dict[UsageGroupName, list[NamespaceUsage]] = {
        "platform": [],
        "projects": [],
        "system": [],
        "other": [],
    }
    platform_pods: dict[str, list[ServicePod]] = {}
    images = {}
    for ns, pod, uid, image in sorted(extra["images"]):
        images.setdefault((ns, pod, uid), []).append(image)
    for ns, pod, uid, phase in sorted(extra["active_pods"]):
        if _group_name(ns, projects, platform) != "platform":
            continue
        ready = extra["pod_ready"].get((ns, pod, uid))
        platform_pods.setdefault(ns, []).append(
            ServicePod(
                name=pod,
                images=images.get((ns, pod, uid), []),
                restarts=extra["restarts"].get((ns, pod, uid)),
                phase=phase,
                ready=bool(ready) if ready in (0, 1) else None,
            )
        )
    inventory = {name for (name,) in extra["namespaces"]}
    active_counts: dict[str, int] = {}
    phase_counts: dict[str, int] = {}
    for (ns, phase), count in extra["pods"].items():
        active_counts[ns] = active_counts.get(ns, 0) + int(count)
        phase_counts[phase] = phase_counts.get(phase, 0) + int(count)
    if phase_counts:
        for ns in inventory:
            active_counts.setdefault(ns, 0)
    # An empty scoped result alone cannot distinguish idle services from missing metrics.
    if pod_query_ok and extra["pods"]:
        for name in inventory & platform:
            if active_counts.get(name) == 0:
                platform_pods.setdefault(name, [])
    namespaces = (
        inventory | active_counts.keys() | by_namespace.keys() | ns_requests.keys() | ns_limits.keys()
    )
    for name in sorted(namespaces | projects | platform | {"kube-system"}):
        group = _group_name(name, projects, platform)
        groups[group].append(
            NamespaceUsage(
                namespace=name,
                active_pods=active_counts.get(name),
                service=labels.get(name, name) if group == "platform" else None,
                pods=platform_pods.get(name) if group == "platform" else None,
                usage=_total(by_namespace.get(name, [])),
                requests=ns_requests.get(name, ComputeResources()),
                limits=ns_limits.get(name, ComputeResources()),
            )
        )

    usage_groups = [
        InfrastructureUsageGroup(
            name=name,
            usage=_total(namespace.usage for namespace in members),
            namespaces=members,
        )
        for name, members in groups.items()
    ]
    reasons: dict[str, dict[str, int]] = {}
    for (namespace, reason), count in extra["pending_reasons"].items():
        if count > 0:
            reasons.setdefault(namespace, {})[reason] = int(count)
    return InfrastructureSnapshot(
        evaluated_at=evaluated_at,
        service_labels_available=bool(labels),
        capacity=_total((node.capacity for node in nodes), require_all=True),
        namespace_count=len(inventory) or None,
        running_pods=phase_counts.get("Running"),
        pending_reasons=reasons,
        pending_pods=phase_counts.get("Pending"),
        requests=_total(requests.values()),
        limits=_total(limits.values()),
        allocatable=_total((node.allocatable for node in nodes), require_all=True),
        usage=_total(group.usage for group in usage_groups),
        nodes=nodes,
        usage_groups=usage_groups,
    )


async def project_resources(
    snapshot: InfrastructureSnapshot, projects: Set[str], url: HttpUrl
) -> dict[str, ProjectResources]:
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
    resources = {}
    for name in projects:
        reading = readings.get(name, ComputeResources())
        # Only infer zero when the quota confirms no active pods.
        if quotas.get((name, "pods", "used")) == 0:
            reading = ComputeResources(
                cpu_cores=reading.cpu_cores if reading.cpu_cores is not None else 0,
                memory_bytes=reading.memory_bytes if reading.memory_bytes is not None else 0,
            )
        resources[name] = ProjectResources(
            usage=reading,
            limits=ComputeResources(
                cpu_cores=quotas.get((name, "limits.cpu", "hard")),
                memory_bytes=quotas.get((name, "limits.memory", "hard")),
            ),
        )
    return resources


def membership_usage(resources: dict[str, ProjectResources], projects: Set[str]) -> MembershipUsage:
    return MembershipUsage(
        project_count=len(projects),
        usage=_total((resources[name].usage for name in projects), require_all=True),
        limits=_total((resources[name].limits for name in projects), require_all=True),
    )
