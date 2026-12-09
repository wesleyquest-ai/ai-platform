import logging
from collections.abc import Callable, Iterator, Set
from contextlib import contextmanager
from typing import Literal

from kubernetes import client, config
from kubernetes.client.exceptions import ApiException
from urllib3.exceptions import HTTPError

from ..schemas import (
    KubernetesProject,
    KubernetesProjectDetail,
    KubernetesProjects,
    KubernetesProjectStatus,
    Pod,
    ResourceQuota,
    ResourceQuotaEntry,
)

logger = logging.getLogger(__name__)

KubernetesMode = Literal["demo", "kubeconfig", "in-cluster"]
_QUOTA_KEYS = ("requests.cpu", "requests.memory", "limits.cpu", "limits.memory", "cpu", "memory")
_TIMEOUT = (3, 10)


def _pages(list_resources: Callable, namespace: str) -> Iterator:
    continuation = None
    while True:
        page = list_resources(
            namespace=namespace, limit=250, _continue=continuation, _request_timeout=_TIMEOUT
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
        yield client.CoreV1Api(api_client)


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


def read_projects(namespaces: Set[str], mode: KubernetesMode, kubeconfig: str | None) -> KubernetesProjects:
    projects = []
    if not namespaces:
        return KubernetesProjects(items=projects)
    with _core_api(mode, kubeconfig) as api:
        for namespace in sorted(namespaces):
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
                    pod_count=len(pods),
                )
            )
    return KubernetesProjects(items=projects)


def read_project(namespace: str, mode: KubernetesMode, kubeconfig: str | None) -> KubernetesProjectDetail:
    with _core_api(mode, kubeconfig) as api:
        pods = _read_pods(api, namespace)
        quotas = [_quota(item) for item in _pages(api.list_namespaced_resource_quota, namespace)]
    return KubernetesProjectDetail(
        namespace=namespace,
        status=_project_status(pods),
        pods=sorted(pods, key=lambda pod: pod.name),
        quotas=sorted((quota for quota in quotas if quota.entries), key=lambda quota: quota.name),
    )
