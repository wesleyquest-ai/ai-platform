import asyncio

from fastapi import HTTPException
from kubernetes.client.exceptions import ApiException
from kubernetes.config import ConfigException
from urllib3.exceptions import HTTPError

from .. import catalog
from ..auth import Principal
from ..config import Settings
from ..integrations import gitops, kubernetes
from ..schemas import (
    InfrastructureDisabled,
)
from .allocation import check_reduction, read_infrastructure


async def manage_project(
    change: catalog.Change, projects: dict[str, catalog.Definition], settings: Settings, user: Principal
):
    if not settings.gitops_repository or not settings.gitops_write_token:
        raise HTTPException(503, "GitOps writes are disabled.")
    change.validate_against(projects)
    if change.project and (
        not change.previous or change.previous.development != change.project.development
    ):
        snapshot = await read_infrastructure(settings, set(projects))
        if isinstance(snapshot, InfrastructureDisabled):
            raise HTTPException(503, "Cannot verify cluster allocatable resources.")
        cpu = snapshot.allocatable.cpu_cores
        memory = snapshot.allocatable.memory_bytes
        if not snapshot.nodes or cpu is None or memory is None:
            raise HTTPException(503, "Cluster allocatable data is incomplete. Retry later.")
        requested = change.project.development
        exceeded = []
        # Node CPU values can accumulate floating point noise at a whole mCPU boundary.
        if requested.cpuRequestMillis > round(cpu * 1000, 7):
            exceeded.append("CPU")
        if requested.memoryRequestMiB * 2**20 > memory:
            exceeded.append("memory")
        if exceeded:
            raise HTTPException(
                422, f"Project {' and '.join(exceeded)} requests exceed cluster allocatable capacity."
            )
        if change.previous:
            await check_reduction(change.previous, change.project, settings)
    if change.action == "delete":
        try:
            occupied = await asyncio.to_thread(
                kubernetes.has_project_data, change.id, settings.kubernetes_mode, settings.kubeconfig
            )
        except (ApiException, ConfigException, HTTPError, OSError) as exc:
            raise HTTPException(503, "Cannot verify the project's workloads and volume claims.") from exc
        if occupied:
            raise HTTPException(409, "Remove workloads, Pods and volume claims before archiving.")
    return await gitops.commit(
        change, projects, settings.gitops_repository, settings.gitops_write_token, user.id
    )
