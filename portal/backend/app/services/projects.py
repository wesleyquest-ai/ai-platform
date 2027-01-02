import asyncio
import logging

from fastapi import HTTPException

from .. import catalog
from ..core.auth import Principal
from ..core.config import Settings
from ..integrations import drain, gitops, kubernetes
from ..services import resource_pool as pool
from .allocation import check_reduction, read_capacity


def ensure_production_available(key, settings):
    try:
        with kubernetes._core_api(settings.kubernetes_mode, settings.kubeconfig) as api:
            drain.require_no_production(api, key)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(503, "Cannot check production namespace ownership.") from exc


async def manage_project(
    change: catalog.Change,
    projects: dict[str, catalog.Definition],
    settings: Settings,
    user: Principal,
    holds: dict[str, catalog.Definition] | None = None,
):
    if not settings.gitops_repository or not settings.gitops_write_token:
        raise HTTPException(503, "GitOps writes are disabled.")
    change.validate_against(projects)
    if (
        change.project
        and change.project.production
        and not (change.previous and change.previous.production)
    ):
        await asyncio.to_thread(ensure_production_available, change.id, settings)
    reserved = None
    if change.changes_capacity:
        snapshot = await read_capacity(settings)
        reserved = pool.read(settings.projects_file)
        pool.validate(snapshot, {**(holds or {}), **projects}, reserved, change.project)
    if change.previous and change.project:
        await check_reduction(change.previous, change.project, settings)
    if change.action == "purge":
        raise HTTPException(409, "Use the permanent deletion workflow.")
    receipt = await gitops.commit(
        change,
        projects,
        settings.gitops_repository,
        settings.gitops_write_token,
        user.id,
        gitlab_url=settings.gitops_web_url if settings.gitops_provider == "gitlab" else None,
        expected_reserve=reserved,
    )
    logging.getLogger("uvicorn.error").info(
        "Project GitOps action=%s project=%s actor=%s commit=%s",
        change.action,
        change.id,
        user.id,
        receipt.get("commit"),
    )
    return receipt


async def update_reserve(
    change: pool.ReserveChange,
    projects: dict[str, catalog.Definition],
    settings: Settings,
    user: Principal,
    holds: dict[str, catalog.Definition] | None = None,
):
    if not settings.gitops_repository or not settings.gitops_write_token:
        raise HTTPException(503, "GitOps writes are disabled.")
    if change.previous != pool.read(settings.projects_file):
        raise gitops.conflict()
    if change.previous == change.reserved:
        raise HTTPException(422, "Provide a changed reserve.")
    snapshot = await read_capacity(settings)
    pool.validate(
        snapshot, {**(holds or {}), **projects}, change.reserved, previous_reserve=change.previous
    )
    return await gitops.commit(
        change,
        projects,
        settings.gitops_repository,
        settings.gitops_write_token,
        user.id,
        gitlab_url=settings.gitops_web_url if settings.gitops_provider == "gitlab" else None,
        expected_reserve=change.previous,
    )
