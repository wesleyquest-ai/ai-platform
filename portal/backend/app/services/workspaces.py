"""Stop revoked users' compute without deleting their persistent storage."""

import asyncio
import logging

from starlette.concurrency import run_in_threadpool

from ..api.workspaces import connect
from ..integrations.kubernetes import _TIMEOUT
from ..integrations.workspaces import APP, NAME, OWNER, identity, valid_home

logger = logging.getLogger(__name__)


def running(ctx, project):
    with connect(ctx, project, "") as ws:
        items = ws.apps.list_namespaced_deployment(
            ws.ns, label_selector=f"{APP}={NAME}", _request_timeout=_TIMEOUT
        ).items
        return [
            (dep.metadata.name, dep.metadata.labels[OWNER])
            for dep in items
            if valid_home(dep.metadata) and not dep.metadata.deletion_timestamp
        ]


def stop(ctx, project, name, owner):
    with connect(ctx, project, owner) as ws:
        ws.change(name, "stop")


async def reconcile(ctx, project):
    active = await run_in_threadpool(running, ctx, project)
    if not active:
        return
    db = ctx.auth.memberships
    async with db.pool.connection() as conn:
        result = await conn.execute(
            "SELECT subject FROM project_members WHERE issuer=%s AND project=%s "
            "AND role IN ('owner','developer')",
            (db.issuer, project),
        )
        allowed = {identity(db.issuer, row["subject"]) async for row in result}
    for name, owner in active:
        if owner not in allowed:
            await run_in_threadpool(stop, ctx, project, name, owner)


def sync_pull(ctx, project):
    with connect(ctx, project, "") as ws:
        ws.ensure_pull_secret()


async def worker(ctx):
    while True:
        try:
            projects = ctx.definitions()
        except Exception as exc:
            logger.warning("Workspace catalog unavailable (%s)", type(exc).__name__)
            projects = {}
        for project in projects:
            try:
                await reconcile(ctx, project)
                if ctx.settings.workspace_pull_secret:
                    await run_in_threadpool(sync_pull, ctx, project)
            except Exception as exc:
                logger.warning("Workspace reconciliation for %s failed (%s)", project, type(exc).__name__)
        await asyncio.sleep(30)
