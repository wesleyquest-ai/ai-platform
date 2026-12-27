"""Track project writes independently of the lifetime of an HTTP request."""

import asyncio
import logging

from fastapi import HTTPException
from psycopg.types.json import Jsonb

from .. import catalog
from ..integrations import git_confirmation, gitops, kubernetes, trace
from . import service_operations


async def holds(store):
    if not store:
        return {}
    async with store.pool.connection() as conn:
        rows = await conn.execute(
            "SELECT project,definition FROM project_deletions WHERE issuer=%s AND phase!='done'",
            (store.issuer,),
        )
        return {r["project"]: catalog.Definition.model_validate(r["definition"]) async for r in rows}


async def transition(conn, oid, phase, calls, revision=None, failure=None):
    await conn.execute(
        """UPDATE project_changes SET phase=%s,revision=coalesce(%s,revision),
        failure=%s,updated_at=clock_timestamp() WHERE id=%s""",
        (phase, revision, failure, oid),
    )
    await conn.execute(
        """INSERT INTO change_events(operation_id,phase,detail,revision,calls)
        VALUES (%s,%s,%s,%s,%s)""",
        (oid, phase, failure, revision, Jsonb(calls)),
    )


async def track(store, change, actor, write):
    async with store.pool.connection() as conn:
        await git_confirmation.guard(conn, store.issuer, change.id)
        row = await conn.execute(
            """INSERT INTO project_changes(issuer,project,actor,kind,definition)
            VALUES (%s,%s,%s,%s,%s) RETURNING id""",
            (store.issuer, change.id, actor, change.action, Jsonb(change.project.model_dump())),
        )
        oid = (await row.fetchone())["id"]
        await conn.execute("INSERT INTO change_events(operation_id,phase) VALUES (%s,'requested')", (oid,))
    with git_confirmation.operation(oid), trace.capture() as calls:
        try:
            receipt = await write()
        except git_confirmation.Unconfirmed:
            # Leave the operation pending for read-only confirmation.
            raise
        except Exception as exc:
            code = f" (HTTP {exc.status_code})" if isinstance(exc, HTTPException) else ""
            async with store.pool.connection() as conn:
                await transition(
                    conn,
                    oid,
                    "commit",
                    calls,
                    failure=f"Could not confirm GitOps write{code}. Check main before retrying.",
                )
            raise
        async with store.pool.connection() as conn:
            await transition(conn, oid, "sync", calls, receipt["commit"])
        return {**receipt, "operation_id": oid}


async def tick(store, settings):
    async with store.pool.connection() as conn:
        rows = await conn.execute(
            """SELECT *,started_at < now()-interval '15 minutes' AS expired
            FROM project_changes WHERE issuer=%s AND failure IS NULL
            AND (phase='sync' OR (phase='commit' AND started_at < now()-interval '2 minutes'
              AND updated_at < now()-interval '30 seconds'))
            ORDER BY updated_at LIMIT 1 FOR UPDATE SKIP LOCKED""",
            (store.issuer,),
        )
        job = await rows.fetchone()
        if not job:
            return
        oid = job["id"]
        if job["expired"]:
            await transition(
                conn,
                oid,
                job["phase"],
                [],
                failure="GitOps commit unconfirmed. Inspect main before retrying."
                if job["phase"] == "commit"
                else "Verification timed out. Check Argo CD and the live quota.",
            )
            return

        await conn.execute("UPDATE project_changes SET updated_at=now() WHERE id=%s", (oid,))
        with trace.capture() as calls:
            try:
                if job["phase"] == "commit":
                    revision = await gitops.confirmed_revision(settings, oid)
                    if revision:
                        await transition(conn, oid, "sync", calls, revision)
                    return
                target = catalog.Definition.model_validate(job["definition"])
                if catalog.read(settings.projects_file).get(target.id) != target:
                    return
                state = await asyncio.to_thread(kubernetes.project_quota_status, target, settings)
            except Exception as exc:
                logging.getLogger(__name__).warning("Verification deferred (%s)", type(exc).__name__)
                return
            if state == "Active":
                await transition(conn, oid, "done", calls)


async def worker(store, settings, first_sync):
    while True:
        try:
            await tick(store, settings)
            await service_operations.tick(store, settings, first_sync)
        except Exception as exc:
            logging.getLogger(__name__).warning("Change worker deferred (%s)", type(exc).__name__)
        await asyncio.sleep(5)
