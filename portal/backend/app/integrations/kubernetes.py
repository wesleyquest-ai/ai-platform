import logging
from collections.abc import Callable, Iterator, Set
from contextlib import contextmanager
from decimal import Decimal
from typing import Literal

from kubernetes import client, config
from kubernetes.client.exceptions import ApiException
from kubernetes.utils.quantity import parse_quantity
from urllib3.exceptions import HTTPError

from ..core.schemas import (
    ComputeResources,
    InfrastructureNode,
    KubernetesProject,
    KubernetesProjectDetail,
    KubernetesProjects,
    KubernetesProjectStatus,
    Pod,
    ResourceQuota,
    ResourceQuotaEntry,
)
from ..rendering.cluster_config import CLUSTER_ID
from .trace import instrument

logger = logging.getLogger(__name__)

KubernetesMode = Literal["demo", "kubeconfig", "in-cluster"]
_QUOTA_KEYS = (
    "requests.cpu",
    "requests.memory",
    "limits.cpu",
    "limits.memory",
    "cpu",
    "memory",
    "pods",
    "requests.storage",
    "persistentvolumeclaims",
)
_TIMEOUT = (3, 10)
ASSET_ID = "platform.ai-platform.io/asset-id"


def _pages(list_resources: Callable, namespace: str | None = None) -> Iterator:
    continuation = None
    while True:
        page = list_resources(
            **({"namespace": namespace} if namespace is not None else {}),
            limit=250,
            _continue=continuation,
            _request_timeout=_TIMEOUT,
        )
        yield from page.items
        continuation = page.metadata._continue
        if not continuation:
            return


def _pod(resource: client.V1Pod) -> Pod:
    status = resource.status or client.V1PodStatus()
    containers = status.container_statuses or []
    states = (status.init_container_statuses or []) + containers
    reason = status.reason or next(
        (
            container.state.waiting.reason
            for container in states
            if container.state and container.state.waiting and container.state.waiting.reason
        ),
        None,
    )
    if not reason:
        reason = next(
            (
                condition.reason
                for condition in status.conditions or []
                if condition.type == "PodScheduled" and condition.status == "False"
            ),
            None,
        )
    is_ready = not resource.metadata.deletion_timestamp and any(
        condition.type == "Ready" and condition.status == "True" for condition in status.conditions or []
    )
    return Pod(
        node_name=resource.spec.node_name,
        restarts=sum(c.restart_count or 0 for c in states),
        created_at=resource.metadata.creation_timestamp,
        name=resource.metadata.name,
        phase=status.phase or "Unknown",
        ready=sum(container.ready for container in containers),
        total=len(resource.spec.containers),
        is_ready=is_ready,
        reason=reason,
    )


def _quota(resource: client.V1ResourceQuota) -> ResourceQuota:
    status = resource.status or client.V1ResourceQuotaStatus()
    hard = status.hard or resource.spec.hard or {}
    used = status.used or {}
    return ResourceQuota(
        name=resource.metadata.name,
        entries=[
            ResourceQuotaEntry(resource=key, used=used.get(key), hard=hard[key])
            for key in _QUOTA_KEYS
            if key in hard
        ],
    )


@contextmanager
def _core_api(mode: KubernetesMode, kubeconfig: str | None) -> Iterator[client.CoreV1Api]:
    configuration = client.Configuration()
    if mode == "in-cluster":
        config.load_incluster_config(client_configuration=configuration)
    elif mode == "kubeconfig" and kubeconfig:
        config.load_kube_config(
            config_file=kubeconfig, client_configuration=configuration, persist_config=False
        )
    else:
        raise config.ConfigException("Set PORTAL_KUBECONFIG to an explicit kubeconfig path.")

    # Respect client timeouts and return transient failures to the portal's retry control.
    configuration.retries = 0
    with client.ApiClient(configuration) as api_client:
        instrument(api_client.rest_client)
        yield client.CoreV1Api(api_client)


def node_assets(api: client.CoreV1Api) -> dict[str, str]:
    """Look up names once per pod batch. Missing node access must not hide pods."""
    try:
        return {
            node.metadata.name: asset
            for node in _pages(api.list_node)
            if (asset := (node.metadata.labels or {}).get(ASSET_ID))
        }
    except (ApiException, HTTPError, OSError):
        return {}


def _read_pods(api: client.CoreV1Api, namespace: str) -> list[Pod]:
    return [_pod(item) for item in _pages(api.list_namespaced_pod, namespace)]


def _project_status(pods: list[Pod]) -> KubernetesProjectStatus:
    if not pods:
        return "No workloads"
    active = [pod for pod in pods if pod.phase != "Succeeded"]
    if not active:
        return "Completed"
    if all(pod.phase == "Running" and pod.is_ready for pod in active):
        return "Healthy"
    return "Needs attention"


def read_projects(
    namespaces: Set[str],
    mode: KubernetesMode,
    kubeconfig: str | None,
    expected: dict[str, dict[str, str]] | None = None,
) -> KubernetesProjects:
    projects = []
    if not namespaces:
        return KubernetesProjects(items=projects)
    with _core_api(mode, kubeconfig) as api:
        for namespace in sorted(namespaces):
            lifecycle = None
            if expected and namespace in expected:
                try:
                    lifecycle = _quota_status(api, namespace, mode, kubeconfig, expected[namespace])
                except (ApiException, HTTPError, OSError, ValueError, ArithmeticError):
                    lifecycle = "Unavailable"
            try:
                pods = _read_pods(api, namespace)
            except (ApiException, HTTPError, OSError) as exc:
                logger.warning(
                    "Kubernetes Pod list failed (%s, status %s)",
                    type(exc).__name__,
                    getattr(exc, "status", None),
                )
                projects.append(
                    KubernetesProject(
                        id=namespace,
                        name=namespace,
                        namespace=namespace,
                        status="Unavailable",
                        lifecycle=lifecycle,
                        pod_count=None,
                    )
                )
                continue
            projects.append(
                KubernetesProject(
                    id=namespace,
                    name=namespace,
                    namespace=namespace,
                    status=_project_status(pods),
                    lifecycle=lifecycle,
                    pod_count=len(pods),
                )
            )
    return KubernetesProjects(items=projects)


def read_project(namespace: str, mode: KubernetesMode, kubeconfig: str | None) -> KubernetesProjectDetail:
    with _core_api(mode, kubeconfig) as api:
        pods = _read_pods(api, namespace)
        if any(pod.node_name for pod in pods):
            assets = node_assets(api)
            for pod in pods:
                if pod.node_name:
                    pod.node_asset_id = assets.get(pod.node_name)
        quotas = [_quota(item) for item in _pages(api.list_namespaced_resource_quota, namespace)]
    return KubernetesProjectDetail(
        namespace=namespace,
        status=_project_status(pods),
        pods=sorted(pods, key=lambda pod: pod.name),
        quotas=sorted((quota for quota in quotas if quota.entries), key=lambda quota: quota.name),
    )


def project_quota_status(target, settings):
    from ..rendering.project_renderer import hard_limits

    for environment, suffix in (("development", "dev"), ("production", "prod")):
        if getattr(target, environment):
            state = quota_status(
                f"{target.id}-{suffix}",
                settings.kubernetes_mode,
                settings.kubeconfig,
                hard_limits(target.model_dump(), environment),
            )
            if state != "Active":
                return state
    return "Active"


def quota_status(
    namespace: str, mode: KubernetesMode, kubeconfig: str | None, expected: dict[str, str]
) -> str:
    with _core_api(mode, kubeconfig) as api:
        return _quota_status(api, namespace, mode, kubeconfig, expected)


def _quota_status(api, namespace, mode, kubeconfig, expected):
    quota = next(
        (
            q
            for q in _pages(api.list_namespaced_resource_quota, namespace)
            if q.metadata.name == "project-capacity"
        ),
        None,
    )
    if not quota or not quota.status or not quota.status.hard:
        return "Provisioning"
    observed = quota.status.hard
    if not all(
        k in observed and parse_quantity(observed[k]) == parse_quantity(v) for k, v in expected.items()
    ):
        return "Updating"
    return "Active"


def claim_consumers(api, namespace):
    consumers = {}
    try:
        for pod in _pages(api.list_namespaced_pod, namespace):
            if pod.status and pod.status.phase in ("Failed", "Succeeded"):
                continue
            for volume in pod.spec.volumes or []:
                if claim := volume.persistent_volume_claim:
                    consumers.setdefault(claim.claim_name, set()).add(pod.metadata.name)
    except (ApiException, HTTPError, OSError):
        return None
    return consumers


def read_inventory(
    namespace: str, mode: KubernetesMode, kubeconfig: str | None, section: str
) -> list[dict[str, str]]:
    with _core_api(mode, kubeconfig) as api:
        if section == "storage":
            consumers = claim_consumers(api, namespace)
            return [
                {
                    "name": p.metadata.name,
                    "status": p.status.phase or "Unknown",
                    "pods": ", ".join(sorted(consumers.get(p.metadata.name, ())))
                    if consumers is not None
                    else "Unknown",
                    "access_modes": ", ".join(p.spec.access_modes or []) or "—",
                    "storage_class": p.spec.storage_class_name or "—",
                    "capacity": (p.status.capacity or {}).get("storage", "—"),
                }
                for p in _pages(api.list_namespaced_persistent_volume_claim, namespace)
            ]
        if section == "events":
            return recent_events(api, namespace)
        apps = client.AppsV1Api(api.api_client)
        batch = client.BatchV1Api(api.api_client)
        workloads = []
        for kind, read in (
            ("Deployment", apps.list_namespaced_deployment),
            ("StatefulSet", apps.list_namespaced_stateful_set),
            ("DaemonSet", apps.list_namespaced_daemon_set),
            ("Job", batch.list_namespaced_job),
            ("CronJob", batch.list_namespaced_cron_job),
        ):
            for item in _pages(read, namespace):
                s = item.status
                if kind == "Job":
                    state = (
                        f"{s.active or 0} active · {s.succeeded or 0} succeeded · {s.failed or 0} failed"
                    )
                elif kind == "CronJob":
                    state = "Suspended" if item.spec.suspend else item.spec.schedule
                elif kind == "DaemonSet":
                    state = f"{s.number_ready}/{s.desired_number_scheduled} ready"
                else:
                    state = f"{s.ready_replicas or 0}/{item.spec.replicas} ready"
                workloads.append({"kind": kind, "name": item.metadata.name, "state": state})
        return workloads


def pvc_requests(namespace: str, mode: KubernetesMode, kubeconfig: str | None) -> tuple[int, Decimal]:
    # ResourceQuota.status.used may omit storage until the first storage quota is applied.
    count, total = 0, Decimal(0)
    with _core_api(mode, kubeconfig) as api:
        for claim in _pages(api.list_namespaced_persistent_volume_claim, namespace):
            size = parse_quantity(claim.spec.resources.requests["storage"])
            if not size.is_finite() or size < 0:
                raise ValueError("Invalid PVC storage request")
            total += size
            count += 1
    return count, total


def quota_used(namespace: str, mode: KubernetesMode, kubeconfig: str | None) -> dict[str, str]:
    with _core_api(mode, kubeconfig) as api:
        for item in _pages(api.list_namespaced_resource_quota, namespace):
            if item.metadata.name == "project-capacity" and item.status and item.status.used:
                return item.status.used
    raise ValueError("Quota usage unavailable")


def _node_resources(values: dict | None) -> ComputeResources:
    def quantity(key):
        if not values or key not in values:
            return None
        value = parse_quantity(values[key])
        if not value.is_finite() or value < 0:
            raise ValueError("Invalid node resource quantity")
        return float(value)

    return ComputeResources(
        cpu_cores=quantity("cpu"), memory_bytes=quantity("memory"), gpu=quantity("nvidia.com/gpu") or 0
    )


def list_nodes(mode: KubernetesMode, kubeconfig: str | None) -> list[InfrastructureNode]:
    nodes = []
    with _core_api(mode, kubeconfig) as api:
        for node in _pages(api.list_node):
            status = node.status or client.V1NodeStatus()
            ready = next((c.status for c in status.conditions or [] if c.type == "Ready"), None)
            nodes.append(
                InfrastructureNode(
                    name=node.metadata.name,
                    asset_id=(node.metadata.labels or {}).get(ASSET_ID) or None,
                    cluster=CLUSTER_ID,
                    hostname=next(
                        (a.address for a in status.addresses or [] if a.type == "Hostname"),
                        (node.metadata.labels or {}).get("kubernetes.io/hostname"),
                    ),
                    architecture=(node.metadata.labels or {}).get("kubernetes.io/arch"),
                    blocked=any(
                        t.effect in ("NoSchedule", "NoExecute")
                        for t in (node.spec.taints or [] if node.spec else [])
                    ),
                    ready=ready == "True" if ready is not None else None,
                    cordoned=bool(
                        node.metadata.deletion_timestamp or (node.spec and node.spec.unschedulable)
                    ),
                    capacity=_node_resources(status.capacity),
                    allocatable=_node_resources(status.allocatable),
                    allocatable_pods=(status.allocatable or {}).get("pods"),
                )
            )
    return sorted(nodes, key=lambda n: n.name)


def event_hint(message):
    # Only fixed labels cross the API boundary, never the raw event message.
    text = (message or "").lower()
    for patterns, hint in (
        (("exceeded quota",), "Resource quota exceeded"),
        (("insufficient cpu",), "Insufficient CPU"),
        (("insufficient memory",), "Insufficient memory"),
        (("unbound immediate persistentvolumeclaims",), "Waiting for storage"),
        (("readiness probe failed",), "Readiness check failed"),
        (("liveness probe failed",), "Liveness check failed"),
    ):
        if any(pattern in text for pattern in patterns):
            return hint
    if "pull image" in text:
        if any(s in text for s in ("unauthorized", "forbidden", "denied", "401 ", "403 ")):
            return "Registry access denied"
        if "manifest unknown" in text or "not found" in text:
            return "Image not found"
    return None


def recent_events(api, namespace, owners=None):
    rows = []
    for e in _pages(api.list_namespaced_event, namespace):
        if owners is not None and e.involved_object.uid not in owners:
            continue
        stamp = (
            (e.series and e.series.last_observed_time)
            or e.last_timestamp
            or e.event_time
            or e.metadata.creation_timestamp
        )
        rows.append(
            {
                "time": stamp.isoformat() if stamp else "",
                "type": e.type or "Unknown",
                "object": f"{e.involved_object.kind}/{e.involved_object.name}",
                "reason": e.reason or "—",
            }
        )
        if owners is not None and e.type == "Warning":
            rows[-1]["hint"] = event_hint(e.message)
    return sorted(rows, key=lambda row: row["time"], reverse=True)[:50]
