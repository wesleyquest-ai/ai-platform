"""Stop revoked users' compute without deleting their persistent storage."""

import asyncio
import logging

from starlette.concurrency import run_in_threadpool

from ..api.workspaces import connect
from ..integrations.kubernetes import _TIMEOUT
from ..integrations.workspaces import APP, INSTANCE, NAME, OWNER, RESTART, identity, optional, valid_home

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
            "SELECT subject FROM effective_members WHERE issuer=%s AND project=%s "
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


def confirmed(ctx, op):
    """Observe only the authenticated actor's resources. Never replay a write."""
    name, action = op["workspace_id"], op["action"]
    owner = identity(ctx.auth.issuer, op["actor"])
    with connect(ctx, op["project"], owner) as ws:
        selector = f"{APP}={NAME},{OWNER}={owner},{INSTANCE}={name}"
        if action == "delete":
            for read in (
                ws.core.read_namespaced_persistent_volume_claim,
                ws.apps.read_namespaced_deployment,
                ws.core.read_namespaced_service,
            ):
                if optional(read, name, ws.ns):
                    return False
        else:
            dep = ws.deployment(ws.require(name))
            if action == "stop":
                if dep:
                    return False
            elif not dep or dep.metadata.deletion_timestamp or not dep.status.ready_replicas:
                return False
        pods = ws.core.list_namespaced_pod(ws.ns, label_selector=selector, _request_timeout=_TIMEOUT).items
        if action in ("stop", "delete"):
            return not pods
        return any(
            not pod.metadata.deletion_timestamp
            and (action != "restart" or (pod.metadata.annotations or {}).get(RESTART) == str(op["id"]))
            and pod.status
            and pod.status.phase == "Running"
            and any(c.type == "Ready" and c.status == "True" for c in pod.status.conditions or [])
            for pod in pods
        )


async def verify_pending(ctx):
    db = ctx.auth.memberships
    async with db.pool.connection() as conn:
        await conn.execute(
            """UPDATE workspace_operations SET phase='timeout',updated_at=now(),
               failure='Verification timed out. Check Workspaces before retrying.'
               WHERE issuer=%s AND phase='verify' AND failure IS NULL
               AND started_at < now()-interval '15 minutes'""",
            (db.issuer,),
        )
        # Reserve a bounded batch across replicas. Release the DB connection before cluster I/O.
        rows = await conn.execute(
            """WITH due AS (
                SELECT id FROM workspace_operations WHERE issuer=%s AND phase='verify'
                AND failure IS NULL AND check_after<=now()
                ORDER BY check_after,id LIMIT 6 FOR UPDATE SKIP LOCKED
            ) UPDATE workspace_operations w SET check_after=now()+interval '5 seconds'
              FROM due WHERE w.id=due.id
              RETURNING w.id,w.project,w.actor,w.workspace_id,w.action""",
            (db.issuer,),
        )
        pending = await rows.fetchall()
    if not pending or not ctx.settings.workspace_enabled:
        return
    projects = ctx.definitions()

    async def verify(op):
        try:
            if op["project"] not in projects or not await run_in_threadpool(confirmed, ctx, op):
                return
        except Exception as exc:
            logger.warning("Workspace observation failed (%s)", type(exc).__name__)
            return
        async with db.pool.connection() as conn:
            await conn.execute(
                """UPDATE workspace_operations SET phase='verified',updated_at=clock_timestamp()
                   WHERE issuer=%s AND id=%s AND phase='verify' AND failure IS NULL""",
                (db.issuer, op["id"]),
            )

    await asyncio.gather(*(verify(op) for op in pending))


async def verify_worker(ctx):
    while True:
        try:
            await verify_pending(ctx)
        except Exception as exc:
            logger.warning("Workspace verification unavailable (%s)", type(exc).__name__)
        await asyncio.sleep(5)
