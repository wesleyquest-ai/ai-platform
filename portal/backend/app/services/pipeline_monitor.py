"""Shared observations for active views and durable release verification."""

import asyncio
import logging

from fastapi import HTTPException
from psycopg.types.json import Jsonb

from ..integrations import airflow, deployments

logger = logging.getLogger(__name__)


async def request_snapshots(conn, db, keys):
    """Only receive keys from authorized catalogs. Never store credentials or task logs."""
    params = (
        (db.issuer, *map(list, zip(*sorted(set(keys)), strict=True)))
        if keys
        else (db.issuer, [], [], [], [])
    )
    await conn.execute(
        """
      INSERT INTO pipeline_snapshots (issuer,project,environment,namespace_uid,dag)
      SELECT %s,k.* FROM unnest(%s::text[],%s::text[],%s::text[],%s::text[])
      AS k(project,environment,namespace_uid,dag)
      WHERE NOT EXISTS (SELECT 1 FROM pipeline_snapshots s WHERE s.issuer=%s
        AND (s.project,s.environment,s.namespace_uid,s.dag)=
            (k.project,k.environment,k.namespace_uid,k.dag)
        AND s.requested_at>=now()-interval '15 seconds')
      ORDER BY k.project,k.environment,k.namespace_uid,k.dag
      ON CONFLICT (issuer,project,environment,namespace_uid,dag)
      DO UPDATE SET requested_at=now()
      WHERE pipeline_snapshots.requested_at < now()-interval '15 seconds'
    """,
        (*params, db.issuer),
    )
    return params


async def snapshots(db, keys):
    if not keys:
        return {}
    async with db.pool.connection() as conn:
        params = await request_snapshots(conn, db, keys)
        result = await conn.execute(
            """
          SELECT project,environment,dag,snapshot,checked_at,observed_at,observed_state,failures,
                 checked_at < now()-interval '90 seconds' AS stale
          FROM pipeline_snapshots s JOIN unnest(%s::text[],%s::text[],%s::text[],%s::text[])
          AS k(project,environment,namespace_uid,dag) USING(project,environment,namespace_uid,dag)
          WHERE issuer=%s
        """,
            (*params[1:], db.issuer),
        )
        return {(r["project"], r["environment"], r["dag"]): health(r) for r in await result.fetchall()}


def health(row):
    current = row["snapshot"] if not row["stale"] and not row["failures"] else None
    previous = None
    if current is None and row["observed_at"]:
        previous = dict(at=row["observed_at"], state=row["observed_state"])
    return dict(
        checked=row["checked_at"],
        stale=bool(row["stale"] and row["snapshot"]),
        previous=previous,
        snapshot=current,
    )


def binding(ctx, row, env):
    project = row["project"]
    definition = ctx.definitions().get(project)
    if definition and (env == "dev" or definition.production):
        cfg, created = airflow.connection(ctx.settings, project, env)
        if cfg and cfg["uid"] == row["namespace_uid"]:
            return cfg, created
    raise HTTPException(409, "Connection changed.")


async def refresh(ctx, batch=8):
    db = ctx.auth.memberships
    async with db.pool.connection() as conn:
        cur = await conn.execute(
            """
          WITH due AS (SELECT ctid,check_after AS due_at FROM pipeline_snapshots
             WHERE issuer=%s AND check_after<=now()
             AND requested_at>now()-interval '90 seconds'
             ORDER BY check_after LIMIT %s FOR UPDATE SKIP LOCKED)
          UPDATE pipeline_snapshots s SET check_after=now()+interval '1 minute'
          FROM due WHERE s.ctid=due.ctid RETURNING s.*,extract(epoch FROM now()-due.due_at) AS lag
        """,
            (db.issuer, batch),
        )
        rows = await cur.fetchall()

    if rows and max(r["lag"] for r in rows) > 90:
        logger.info("Pipeline refresh lag %.1fs, batch %d", max(r["lag"] for r in rows), len(rows))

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
        running = (
            data
            and data["runs"]
            and data["runs"][0]["state"] in ("running", "queued", "deferred", "up_for_retry")
        )
        async with db.pool.connection() as conn:
            await conn.execute(
                """
              UPDATE pipeline_snapshots SET checked_at=now(),snapshot=%s,
                observed_state=CASE WHEN %s THEN %s ELSE observed_state END,
                observed_at=CASE WHEN %s THEN now() ELSE observed_at END,
                failures=CASE WHEN %s THEN 0 ELSE least(5,failures+1) END,
                check_after=now()+make_interval(secs=>%s)
              WHERE issuer=%s AND project=%s AND environment=%s AND namespace_uid=%s
              AND dag=%s AND check_after=%s
            """,
                (
                    Jsonb(data) if data else None,
                    data is not None,
                    data["runs"][0]["state"] if data and data["runs"] else None,
                    data is not None,
                    data is not None,
                    5 if running else 30 if data else min(300, 30 * 2 ** min(4, row["failures"])),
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


async def reserve(db, user, project, dag, action, review, env="prod"):
    async with db.pool.connection() as conn:
        scope = (db.issuer, project, review["uid"], dag)
        await conn.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,0))", ("|".join(scope),))
        if action != "pause":
            pending = await conn.execute(
                "SELECT 1 FROM pipeline_operations WHERE issuer=%s AND project=%s AND namespace_uid=%s "
                "AND dag=%s AND check_after IS NOT NULL",
                scope,
            )
            if await pending.fetchone():
                raise HTTPException(409, "A run is pending. Check Activity.")
        cur = await conn.execute(
            """
          INSERT INTO pipeline_releases(issuer,actor,username,project,namespace_uid,dag,
             action,target,revision,environment)
          VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING RETURNING id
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
                env,
            ),
        )
        row = await cur.fetchone()
        if not row:
            raise HTTPException(409, "Another pipeline change is pending. Check Activity.")
        return row["id"]


async def record(db, oid, phase, commit=None, failure=None):
    async with db.pool.connection() as conn:
        if phase == "verified":
            await conn.execute(
                """UPDATE pipeline_snapshots s SET snapshot=NULL,checked_at=NULL,check_after=now()
                FROM pipeline_releases r WHERE r.issuer=%s AND r.id=%s AND
                (s.issuer,s.project,s.environment,s.namespace_uid,s.dag)=(r.issuer,r.project,r.environment,r.namespace_uid,r.dag)""",
                (db.issuer, oid),
            )
        await conn.execute(
            """
          UPDATE pipeline_releases SET
            milestones=CASE WHEN phase<>%s THEN milestones || jsonb_build_object(
              'phase',%s::text,'occurred_at',clock_timestamp(),'revision',%s::text) ELSE milestones END,
            phase=%s, git_commit=coalesce(%s,git_commit),failure=%s,
            updated_at=clock_timestamp(),check_after=CASE WHEN %s THEN now()+interval '10 seconds' END
          WHERE issuer=%s AND id=%s AND check_after IS NOT NULL
        """,
            (
                phase,
                phase,
                commit,
                phase,
                commit,
                failure,
                not failure and phase != "verified",
                db.issuer,
                oid,
            ),
        )


def verify(ctx, row, sync):
    cfg, _ = binding(ctx, row, row.get("environment", "prod"))
    if row.get("action") == "delete":
        return (
            "verified"
            if row["dag"] not in cfg["dags"]
            and any(
                a["name"] == "onprem-airflow-" + row["environment"]
                and a.get("revision") == row["git_commit"]
                and a["sync"] == "Synced"
                and a["health"] == "Healthy"
                and a.get("operation") == "Succeeded"
                for a in sync
            )
            else "syncing"
        )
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
        sync = await asyncio.to_thread(deployments.platform_sync, ctx.settings)
    except Exception as exc:
        logger.warning("Argo CD status unavailable (%s)", type(exc).__name__)
        sync = {}

    async def check(row):
        if not row["git_commit"]:
            system = "Airflow" if row["action"] in ("pause", "resume") else "GitOps"
            await record(
                db,
                row["id"],
                "unconfirmed",
                failure=f"Submission uncertain. Check {system} before retrying.",
            )
            return
        try:
            phase = await asyncio.to_thread(verify, ctx, row, sync.get("airflow-" + row["environment"], []))
        except HTTPException:
            phase = "checking"
        if phase != "verified" and row["expired"]:
            await record(
                db,
                row["id"],
                "unconfirmed",
                failure="Pipeline change not confirmed. Check GitOps and Airflow.",
            )
        else:
            await record(db, row["id"], phase)

    await asyncio.gather(*(check(row) for row in rows))


async def cleanup(ctx):
    db = ctx.auth.memberships
    async with db.pool.connection() as conn:
        await conn.execute(
            "DELETE FROM pipeline_snapshots WHERE issuer=%s AND requested_at<now()-interval '1 day'",
            (db.issuer,),
        )


async def worker(ctx, task, delay):
    next_cleanup = 0
    batch = 8
    while True:
        try:
            if task is refresh and asyncio.get_running_loop().time() >= next_cleanup:
                next_cleanup = asyncio.get_running_loop().time() + 3600
                await cleanup(ctx)
            if task is refresh:
                count = await refresh(ctx, batch)
                if count == batch:
                    batch = min(16, batch * 2)
                    await asyncio.sleep(0.25)
                    continue
                batch = 8
            else:
                await task(ctx)
        except Exception as exc:
            logger.warning("Pipeline %s unavailable (%s)", task.__name__, type(exc).__name__)
        await asyncio.sleep(delay)
