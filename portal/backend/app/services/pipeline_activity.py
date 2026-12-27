"""Record portal submissions and observe Airflow without repeating writes."""

import asyncio
import logging

from fastapi import HTTPException

from ..integrations import airflow

logger = logging.getLogger(__name__)


async def finish(db, oid, state, failure=None, *, submitted=False):
    phase = "failed" if failure else "done" if state == "success" else "running"
    if state == "unknown":
        phase = "unconfirmed"
    if state == "failed":
        phase, failure = "failed", "Pipeline failed. Inspect tasks in Pipelines."
    async with db.pool.connection() as conn:
        await conn.execute(
            """UPDATE pipeline_operations SET phase=%s,failure=%s,updated_at=clock_timestamp(),
          check_after=CASE WHEN %s THEN now()+interval '10 seconds' END
          WHERE issuer=%s AND id=%s AND check_after IS NOT NULL""",
            (phase, failure, phase == "running", db.issuer, oid),
        )
        if submitted or phase != "running":
            await conn.execute(
                """
              UPDATE pipeline_snapshots s SET check_after=now(),checked_at=NULL,snapshot=NULL
              FROM pipeline_operations o WHERE o.issuer=%s AND o.id=%s
                AND (s.issuer,s.project,s.environment,s.namespace_uid,s.dag)=
                    (o.issuer,o.project,o.environment,o.namespace_uid,o.dag)
            """,
                (db.issuer, oid),
            )


async def submit(ctx, user, project, dag, request_id, cfg):
    db = ctx.auth.memberships
    run = "portal__" + str(request_id)
    async with db.pool.connection() as conn:
        # Serialize reservations across replicas, releasing the lock before any network call.
        scope = (db.issuer, project, cfg["uid"], dag)
        await conn.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,0))", ("|".join(scope),))
        cur = await conn.execute(
            """INSERT INTO pipeline_operations
          (issuer,actor,username,project,namespace_uid,dag,run_id,environment)
          SELECT %s,%s,%s,%s,%s,%s,%s,%s WHERE NOT EXISTS (
            SELECT 1 FROM pipeline_operations
            WHERE issuer=%s AND project=%s AND namespace_uid=%s AND dag=%s AND check_after IS NOT NULL
          ) AND NOT EXISTS (
            SELECT 1 FROM pipeline_releases
            WHERE issuer=%s AND project=%s AND namespace_uid=%s AND dag=%s AND check_after IS NOT NULL
          ) ON CONFLICT DO NOTHING RETURNING id""",
            (
                db.issuer,
                user.id,
                user.name,
                project,
                cfg["uid"],
                dag,
                run,
                cfg.get("environment", "dev"),
                *scope,
                *scope,
            ),
        )
        row = await cur.fetchone()
    if not row:
        raise HTTPException(
            409, "Run already submitted or awaiting confirmation. Check Activity before retrying."
        )

    def start():
        with airflow.session(cfg, dag) as client:
            return client.start(request_id)

    try:
        result = await asyncio.to_thread(start)
    except HTTPException as exc:
        if exc.status_code < 500:
            await finish(db, row["id"], None, "Submission rejected. Check pipeline availability.")
        raise
    await finish(db, row["id"], result["state"], submitted=True)
    return result


def observe(ctx, row):
    if row["project"] not in ctx.definitions():
        raise HTTPException(404, "Project removed.")
    cfg, created = airflow.connection(ctx.settings, row["project"], row["environment"])
    if not cfg or cfg["uid"] != row["namespace_uid"]:
        raise HTTPException(409, "Connection changed.")
    with airflow.session(cfg, row["dag"]) as client:
        return client.lookup(row["run_id"], created)[1]["state"]


async def tick(ctx):
    db = ctx.auth.memberships
    async with db.pool.connection() as conn:
        cursor = await conn.execute(
            """WITH due AS (
            SELECT id FROM pipeline_operations WHERE issuer=%s AND check_after<=now()
            ORDER BY check_after LIMIT 6 FOR UPDATE SKIP LOCKED
        ) UPDATE pipeline_operations p SET check_after=now()+interval '90 seconds'
          FROM due WHERE p.id=due.id RETURNING p.*,p.updated_at<now()-interval '15 minutes' AS stale""",
            (db.issuer,),
        )
        rows = await cursor.fetchall()

    async def check(row):
        try:
            state = await asyncio.to_thread(observe, ctx, row)
        except HTTPException:
            if row["stale"]:
                await finish(db, row["id"], "unknown", "Run status unavailable. Check Airflow history.")
        else:
            await finish(db, row["id"], state)

    await asyncio.gather(*(check(row) for row in rows))


async def worker(ctx):
    while True:
        try:
            await tick(ctx)
        except Exception as exc:
            logger.warning("Pipeline monitoring unavailable (%s)", type(exc).__name__)
        await asyncio.sleep(5)
