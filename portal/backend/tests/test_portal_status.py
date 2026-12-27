import asyncio
import os
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from anyio import run
from fastapi import HTTPException

from app.db import Memberships
from app.services import pipeline_monitor
from app.services.pipeline_directory import page_of
from app.services.portal_status import PortalStatus, targets


@pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="dedicated PostgreSQL")
def test_server_groups_large_directory_and_retains_focus():
    db = Memberships(os.environ["TEST_DATABASE_URL"], str(uuid4()))
    keys = [(f"p-{i // 100:03}", "dev", "uid", f"task-{i:05}") for i in range(10000)]
    keys.append(("p-099", "prod", "uid", "task-09999"))

    async def exercise():
        await db.open()
        try:
            assert not (await page_of(db, [], "", "", "", 1))["items"]
            args = db, keys, "", "", "failed", 1
            assert (await page_of(*args, overview=True))["pending"] == 10000
            async with db.pool.connection() as conn:
                await conn.execute(
                    """
                  UPDATE pipeline_snapshots SET checked_at=now(),observed_at=now(),observed_state='failed',
                    snapshot=jsonb_build_object('runs', jsonb_build_array(jsonb_build_object(
                    'state',CASE WHEN environment='dev' THEN 'running' ELSE 'failed' END,'time',now())))
                  WHERE issuer=%s AND dag='task-09999'""",
                    (db.issuer,),
                )
            pinned = await page_of(
                db, keys, "", "", "", 1, pins=["p-099/task-09999", "private/not-visible"]
            )
            assert [row["dag"] for row in pinned["items"][:2]] == ["task-09999"] * 2
            result = await page_of(*args, focus=("p-001", "task-00100"))
            assert (
                result["total"] == 10000 and result["counts"]["Running"] == result["counts"]["Failed"] == 1
            )
            assert result["items"][0]["dag"] == "task-09999" and len(result["items"]) == 9
            assert [r["dag"] for r in result["selected"]] == ["task-00100"]
            summary = await page_of(*args, overview=True)
            focused = await page_of(*args, overview=True, focus=("p-099", "task-09999"))
            assert len(focused["selected"]) == 2 and "health" not in focused["selected"][0]
            assert not summary["items"] and summary["prod_failed"] == 1
            filtered = await page_of(db, keys, "09999", "Failed", "", 2)
            assert [r["environment"] for r in filtered["items"]] == ["dev", "prod"]
            async with db.pool.connection() as conn:
                await conn.execute(
                    """UPDATE pipeline_snapshots SET checked_at=now()-interval '5 minutes'
                    WHERE issuer=%s AND environment='prod'""",
                    (db.issuer,),
                )
            stale = await page_of(db, keys, "", "Unavailable", "", 1)
            assert stale["prod_failed"] == 0 and stale["total"] == 1
            last = stale["items"][1]["health"]
            assert last["stale"] and last["snapshot"] is None and last["previous"]["state"] == "failed"
        finally:
            await db.pool.close()

    run(exercise)


def test_only_portal_overlay_targets_are_returned():
    tag = "a" * 40
    config = targets(f"""
namespace: sample
images:
 - name: example.test/portal-frontend
   newTag: "{tag}"
 - name: example.test/other
   newTag: "{tag}"
""")
    assert config == {
        "namespace": "sample",
        "images": {"portal-frontend": "example.test/portal-frontend:" + tag},
    }


def test_portal_probe_failure_isolated_and_cached():
    service = PortalStatus(None)
    service.desired = AsyncMock(return_value={"namespace": "portal-dev"})
    service.schema = AsyncMock(return_value={"missing": 0})
    service.replicas = AsyncMock(side_effect=TimeoutError)

    async def exercise():
        a, b = await asyncio.gather(service.read(), service.read())
        assert a == b and not a["replicas"] and a["schema"]["missing"] == 0
        service.replicas.assert_awaited_once()

    run(exercise)


@pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="dedicated PostgreSQL")
def test_snapshot_backoff_cleanup_and_replica_contention(monkeypatch):
    db = Memberships(os.environ["TEST_DATABASE_URL"], str(uuid4()))
    ctx = SimpleNamespace(auth=SimpleNamespace(memberships=db))
    keys = [("alpha", "dev", "uid", f"alpha-{i}") for i in range(1000)]

    def down(*args):
        raise HTTPException(503)

    monkeypatch.setattr(pipeline_monitor, "binding", down)

    async def exercise():
        await db.open()
        try:
            assert (await PortalStatus(ctx).schema())["missing"] == 0
            groups = await asyncio.gather(*(pipeline_monitor.snapshots(db, keys) for _ in range(3)))
            assert all(len(rows) == 1000 for rows in groups)
            for n in range(2):
                assert await pipeline_monitor.refresh(ctx) == 8
                async with db.pool.connection() as conn:
                    cur = await conn.execute(
                        """SELECT min(extract(epoch FROM check_after-checked_at)) AS delay
                      FROM pipeline_snapshots WHERE issuer=%s AND checked_at IS NOT NULL""",
                        (db.issuer,),
                    )
                    assert (await cur.fetchone())["delay"] == 30 * (n + 1)
                    await conn.execute(
                        """UPDATE pipeline_snapshots SET check_after=now()-interval '1 hour'
                       WHERE issuer=%s AND checked_at IS NOT NULL""",
                        (db.issuer,),
                    )
            async with db.pool.connection() as conn:
                await conn.execute(
                    """UPDATE pipeline_snapshots SET requested_at=now()-interval '2 days'
                    WHERE issuer=%s""",
                    (db.issuer,),
                )
            await pipeline_monitor.cleanup(ctx)
            async with db.pool.connection() as conn:
                cur = await conn.execute(
                    "SELECT count(*) AS n FROM pipeline_snapshots WHERE issuer=%s", (db.issuer,)
                )
                assert (await cur.fetchone())["n"] == 0
        finally:
            await db.pool.close()

    run(exercise)
