import asyncio
import logging

from fastapi import HTTPException
from kubernetes.client.exceptions import ApiException
from kubernetes.config import ConfigException
from urllib3.exceptions import HTTPError

from .. import catalog, pool
from ..auth import Principal
from ..config import Settings
from ..integrations import gitops, kubernetes, membership
from .allocation import check_reduction, read_capacity


async def ensure_group(settings: Settings, project_id: catalog.ProjectId):
    if (
        not settings.member_secret
        or not settings.member_admin_url
        or not settings.oidc_issuer
        or settings.member_admin_url.scheme != "https"
        or settings.oidc_issuer.scheme != "https"
    ):
        raise HTTPException(503, "Configure portal-members and HTTPS to provision groups.")
    await membership.access(
        str(settings.oidc_issuer),
        str(settings.member_admin_url),
        settings.member_secret,
        project_id,
        ensure_group=True,
    )


async def manage_project(
    change: catalog.Change, projects: dict[str, catalog.Definition], settings: Settings, user: Principal
):
    if not settings.gitops_repository or not settings.gitops_write_token:
        raise HTTPException(503, "GitOps writes are disabled.")
    change.validate_against(projects)
    reserved = None
    if change.project and (
        not change.previous or change.previous.development != change.project.development
    ):
        snapshot = await read_capacity(settings)
        reserved = pool.read(settings.projects_file)
        pool.validate(snapshot, projects, reserved, change.project)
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
    receipt = await gitops.commit(
        change,
        projects,
        settings.gitops_repository,
        settings.gitops_write_token,
        user.id,
        expected_reserve=reserved,
    )
    if change.action == "create":
        # The commit has succeeded. Group retries must never repeat it.
        try:
            await asyncio.wait_for(ensure_group(settings, change.id), timeout=10)
            receipt["group_ready"] = True
        except (TimeoutError, HTTPException):
            logging.getLogger(__name__).warning("Group pending project=%s", change.id)
            receipt["group_ready"] = False
    return receipt


async def update_reserve(
    change: pool.ReserveChange, projects: dict[str, catalog.Definition], settings: Settings, user: Principal
):
    if not settings.gitops_repository or not settings.gitops_write_token:
        raise HTTPException(503, "GitOps writes are disabled.")
    if change.previous != pool.read(settings.projects_file):
        raise gitops.conflict()
    if change.previous == change.reserved:
        raise HTTPException(422, "Provide a changed reserve.")
    snapshot = await read_capacity(settings)
    pool.validate(snapshot, projects, change.reserved, previous_reserve=change.previous)
    return await gitops.commit(
        change,
        projects,
        settings.gitops_repository,
        settings.gitops_write_token,
        user.id,
        expected_reserve=change.previous,
    )
