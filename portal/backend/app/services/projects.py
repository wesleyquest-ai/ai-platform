import logging

from fastapi import HTTPException

from .. import catalog, pool
from ..auth import Principal
from ..config import Settings
from ..integrations import gitops
from .allocation import check_reduction, read_capacity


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
    reserved = None
    if change.project and (
        not change.previous or change.previous.development != change.project.development
    ):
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
