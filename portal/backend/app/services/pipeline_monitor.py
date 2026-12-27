"""Shared observations for active views and durable release verification."""

import asyncio
import logging

from fastapi import HTTPException
from psycopg.types.json import Jsonb

from ..integrations import airflow, deployments

logger = logging.getLogger(__name__)


async def snapshots(db, keys):
    """Only receive keys from authorized catalogs. Never store credentials or task logs."""
    if not keys:
        return {}
    params = (db.issuer, *map(list, zip(*sorted(set(keys)), strict=True)))
    async with db.pool.connection() as conn:
        await conn.execute(
            """
          INSERT INTO pipeline_snapshots (issuer,project,environment,namespace_uid,dag)
          SELECT %s,* FROM unnest(%s::text[],%s::text[],%s::text[],%s::text[])
          ON CONFLICT (issuer,project,environment,namespace_uid,dag)
          DO UPDATE SET requested_at=now()
          WHERE pipeline_snapshots.requested_at < now()-interval '15 seconds'
        """,
            params,
        )
        result = await conn.execute(
            """
          SELECT s.*, checked_at < now()-interval '90 seconds' AS stale
          FROM pipeline_snapshots s JOIN unnest(%s::text[],%s::text[],%s::text[],%s::text[])
          AS k(project,environment,namespace_uid,dag) USING(project,environment,namespace_uid,dag)
          WHERE issuer=%s
        """,
            (*params[1:], db.issuer),
        )
        return {
            (r["project"], r["environment"], r["dag"]): dict(
                checked=r["checked_at"],
                stale=r["stale"],
                snapshot=r["snapshot"] if not r["stale"] else None,
            )
            for r in await result.fetchall()
        }


def binding(ctx, row, env):
    project = row["project"]
    definition = ctx.definitions().get(project)
    if definition and (env == "dev" or definition.production):
        cfg, created = airflow.connection(ctx.settings, project, env)
        if cfg and cfg["uid"] == row["namespace_uid"]:
            return cfg, created
    raise HTTPException(409, "Connection changed.")


async def refresh(ctx):
    db = ctx.auth.memberships
    async with db.pool.connection() as conn:
        cur = await conn.execute(
            """
          WITH due AS (SELECT ctid FROM pipeline_snapshots WHERE issuer=%s AND check_after<=now()
             AND requested_at>now()-interval '90 seconds'
             ORDER BY check_after LIMIT 8 FOR UPDATE SKIP LOCKED)
          UPDATE pipeline_snapshots s SET check_after=now()+interval '1 minute'
          FROM due WHERE s.ctid=due.ctid RETURNING s.*
        """,
            (db.issuer,),
        )
        rows = await cur.fetchall()

    # Resolve namespace identity once per project and environment in this batch.
    bindings = {}

    async def read(row):
        key = (row["project"], row["environment"], row["namespace_uid"])
        if key not in bindings:
            bindings[key] = asyncio.create_task(asyncio.to_thread(binding, ctx, row, row["environment"]))
        try:
            cfg, created = await bindings[key]
            if row["dag"] not in cfg["dags"]:
                raise HTTPException(404, "Pipeline removed.")
            data = await asyncio.to_thread(airflow.recent, cfg, row["dag"], created)
        except HTTPException:
            data = None
        running = data and data["runs"] and data["runs"][0]["state"] in ("running", "queued")
        async with db.pool.connection() as conn:
            await conn.execute(
                """
              UPDATE pipeline_snapshots SET checked_at=now(),snapshot=%s,
                check_after=now()+make_interval(secs=>%s)
              WHERE issuer=%s AND project=%s AND environment=%s AND namespace_uid=%s
              AND dag=%s AND check_after=%s
            """,
                (
                    Jsonb(data) if data else None,
                    5 if running else 30,
                    db.issuer,
                    row["project"],
                    row["environment"],
                    row["namespace_uid"],
                    row["dag"],
                    row["check_after"],
                ),
            )

    await asyncio.gather(*(read(row) for row in rows))
    return len(rows)


async def reserve(db, user, project, dag, action, review):
    async with db.pool.connection() as conn:
        cur = await conn.execute(
            """
          INSERT INTO pipeline_releases(issuer,actor,username,project,namespace_uid,dag,
             action,target,revision)
          VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING RETURNING id
        """,
            (
                db.issuer,
                user.id,
                user.name,
                project,
                review["uid"],
                dag,
                action,
                review["target"],
                review["revision"],
            ),
        )
        row = await cur.fetchone()
        if not row:
            raise HTTPException(409, "Another production release is pending. Check Activity.")
        return row["id"]


async def record(db, oid, phase, commit=None, failure=None):
    async with db.pool.connection() as conn:
        await conn.execute(
            """
          UPDATE pipeline_releases SET phase=%s, git_commit=coalesce(%s,git_commit),failure=%s,
            updated_at=clock_timestamp(),check_after=CASE WHEN %s THEN now()+interval '10 seconds' END
          WHERE issuer=%s AND id=%s AND check_after IS NOT NULL
        """,
            (phase, commit, failure, not failure and phase != "verified", db.issuer, oid),
        )


def verify(ctx, row, sync):
    cfg, _ = binding(ctx, row, "prod")
    if row["dag"] in cfg["dags"]:
        with airflow.session(cfg, row["dag"]) as client:
            info = client.request()
        if (
            info.get("description") == row["target"]
            and not info.get("is_stale")
            and not info.get("has_import_errors")
        ):
            return "verified"
    if any(app["sync"] == "Synced" and app["revision"] == row["git_commit"] for app in sync):
        return "loading"
    return "syncing"


async def reconcile(ctx):
    db = ctx.auth.memberships
    async with db.pool.connection() as conn:
        await conn.execute(
            "DELETE FROM pipeline_snapshots WHERE issuer=%s AND requested_at<now()-interval '1 day'",
            (db.issuer,),
        )
        cur = await conn.execute(
            """
          WITH due AS (SELECT id FROM pipeline_releases WHERE issuer=%s AND check_after<=now()
             ORDER BY check_after LIMIT 4 FOR UPDATE SKIP LOCKED)
          UPDATE pipeline_releases r SET check_after=now()+interval '90 seconds'
          FROM due WHERE r.id=due.id RETURNING r.*,started_at<now()-interval '15 minutes' AS expired
        """,
            (db.issuer,),
        )
        rows = await cur.fetchall()
    if not rows:
        return
    try:
        sync = (await asyncio.to_thread(deployments.platform_sync, ctx.settings)).get("airflow-prod", [])
    except Exception as exc:
        logger.warning("Argo CD status unavailable (%s)", type(exc).__name__)
        sync = []

    async def check(row):
        if not row["git_commit"]:
            await record(
                db, row["id"], "unconfirmed", failure="Submission uncertain. Check GitOps before retrying."
            )
            return
        try:
            phase = await asyncio.to_thread(verify, ctx, row, sync)
        except HTTPException:
            phase = "checking"
        if phase != "verified" and row["expired"]:
            await record(
                db,
                row["id"],
                "unconfirmed",
                failure="Production revision not confirmed. Check GitOps and Airflow.",
            )
        else:
            await record(db, row["id"], phase)

    await asyncio.gather(*(check(row) for row in rows))


async def worker(ctx, task, delay):
    while True:
        try:
            count = await task(ctx)
            if task is refresh and count == 8:
                await asyncio.sleep(0.25)
                continue
        except Exception as exc:
            logger.warning("Pipeline %s unavailable (%s)", task.__name__, type(exc).__name__)
        await asyncio.sleep(delay)
