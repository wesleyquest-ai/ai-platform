"""Coordinate idempotent, catalog-wide scans across API processes."""

import asyncio
import logging
import time
from uuid import uuid4

logger = logging.getLogger(__name__)


async def claim(store, job, owner):
    async with store.pool.connection() as conn:
        row = await conn.execute(
            """INSERT INTO portal_background_jobs (issuer,job,owner,due_at)
               VALUES (%s,%s,%s,clock_timestamp()+interval '90 seconds')
               ON CONFLICT (issuer,job) DO UPDATE SET owner=EXCLUDED.owner,due_at=EXCLUDED.due_at
               WHERE portal_background_jobs.due_at <= clock_timestamp()
               RETURNING owner""",
            (store.issuer, job, owner),
        )
        return await row.fetchone() is not None


async def extend(store, job, owner, *, completed=False):
    async with store.pool.connection() as conn:
        row = await conn.execute(
            """UPDATE portal_background_jobs SET due_at=clock_timestamp()+%s*interval '1 second',
               last_success_at=CASE WHEN %s THEN clock_timestamp() ELSE last_success_at END
               WHERE issuer=%s AND job=%s AND owner=%s AND due_at>clock_timestamp()""",
            (30 if completed else 90, completed, store.issuer, job, owner),
        )
        return row.rowcount == 1


async def worker(ctx, job, scan):
    store = ctx.auth.memberships
    while True:
        owner = uuid4()
        try:
            if await claim(store, job, owner):
                started = time.monotonic()
                task = asyncio.create_task(scan(ctx))
                try:
                    while not (await asyncio.wait({task}, timeout=20))[0]:
                        if not await extend(store, job, owner):
                            raise RuntimeError("Scan ownership lost")
                    await task
                    if await extend(store, job, owner, completed=True):
                        logger.info("Completed %s in %.2fs", job, time.monotonic() - started)
                finally:
                    task.cancel()
                    await asyncio.gather(task, return_exceptions=True)
        except Exception as exc:
            logger.warning("Deferred %s (%s)", job, type(exc).__name__)
        await asyncio.sleep(5)
