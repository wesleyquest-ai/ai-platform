import asyncio
import os
from contextlib import asynccontextmanager
from unittest.mock import AsyncMock, Mock
from uuid import uuid4

import httpx
import pytest
from anyio import run
from fastapi import FastAPI
from test_releases import APP, FILE, FIRST, HEAD, PATH, PROJECT, SECOND, context

from app.api import delivery, service_access
from app.db import Memberships
from app.services import releases


@pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="requires test database")
@pytest.mark.parametrize("health", ["Healthy", "Degraded"])
def test_delivery(monkeypatch, health):
    ctx, user = context()
    ctx.auth.issuer = str(uuid4())
    db = ctx.auth.memberships = Memberships(os.environ["TEST_DATABASE_URL"], ctx.auth.issuer)
    state = dict(
        managed=True, busy=False, sync="Synced", operation="Succeeded", health="Healthy", revision=HEAD
    )
    path = PATH.replace("production", "development")
    appname = APP.replace("-prod", "-dev")
    monkeypatch.setattr(releases, "snapshot", lambda *_: (appname, "uid", path, True, state))
    git = Mock()
    git.read = AsyncMock(return_value=(HEAD, {path: FILE.replace("-prod", "-dev")}))
    git.write = AsyncMock(return_value={"commit": "b" * 40})

    @asynccontextmanager
    async def writer(*args):
        yield git

    monkeypatch.setattr(releases.gitops, "writer", writer)
    monkeypatch.setattr(releases.registry, "verify", AsyncMock())
    monkeypatch.setattr(delivery, "resolve", AsyncMock(return_value=FIRST))
    app = FastAPI()
    app.include_router(delivery.router(ctx))
    url = f"/projects/{PROJECT}/services/dev/demo-api/delivery"

    async def due():
        async with db.pool.connection() as conn:
            await conn.execute("UPDATE development_delivery SET due=now() WHERE issuer=%s", (db.issuer,))

    async def exercise():
        await db.open()
        try:
            await db.login(user.id, user.name)
            async with db.pool.connection() as conn:
                await conn.execute(
                    "INSERT INTO project_members VALUES (%s,%s,%s,'owner')", (db.issuer, PROJECT, user.id)
                )
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url=ctx.auth.origin
            ) as client:
                edit = {"tag": "dev", "uid": "uid", "generation": None}
                assert (await client.post(url, json=edit)).status_code == 403
                client.headers["Origin"] = ctx.auth.origin
                assert (await client.post(url.replace("/dev/", "/prod/"), json=edit)).status_code == 404
                user.roles[PROJECT] = "developer"
                assert (await client.post(url, json=edit)).status_code == 403
                user.roles[PROJECT] = "owner"
                assert (await client.post(url, json=edit)).status_code == 200
                assert (await client.post(url, json=edit)).status_code == 409
                await due()
                assert await delivery.tick(ctx)
                git.write.assert_not_called()
                delivery.resolve.return_value = SECOND
                state["health"] = "Progressing"
                await due()
                await delivery.tick(ctx)
                git.write.assert_not_called()
                state["health"] = health
                if health == "Degraded":
                    delivery.resolve.return_value = FIRST
                    await due()
                    await delivery.tick(ctx)
                    git.write.assert_not_called()
                    assert "Degraded" in (await client.get(url)).json()["rule"]["status"]
                    delivery.resolve.return_value = SECOND
                await due()
                assert sorted(await asyncio.gather(delivery.tick(ctx), delivery.tick(ctx))) == [False, True]
                git.write.assert_awaited_once()
                assert SECOND in git.write.await_args.args[1][path]
                saved = (await client.get(url)).json()["rule"]
                assert saved["observed"] == SECOND
                await due()
                await delivery.tick(ctx)
                git.write.assert_awaited_once()
                git.read.return_value = (HEAD, {path: FILE.replace("-prod", "-dev").replace(FIRST, SECOND)})
                change = releases.Change(
                    action="rollback", current=SECOND, target=FIRST, head=HEAD, uid="uid"
                )
                await releases.release(ctx, user, PROJECT, "dev", "demo-api", change)
                assert (await client.get(url)).json()["rule"] is None
        finally:
            await db.pool.close()

    run(exercise)


def test_gateway_counters(monkeypatch):
    redis = Mock()
    pipe = redis.pipeline.return_value
    pipe.__aenter__ = AsyncMock(return_value=pipe)
    pipe.__aexit__ = AsyncMock(return_value=False)
    pipe.execute = AsyncMock(
        return_value=[[b"5", b"1"], [None, None], [b"2", None], [None, None], [None, None]]
    )
    monkeypatch.setattr(service_access, "time", lambda: 600)
    run(service_access.count_request, redis, "uid", 503)
    pipe.hincrby.assert_any_call("portal:http:uid:10", "errors", 1)
    pipe.expire.assert_called_once_with("portal:http:uid:10", 420)
    assert run(service_access.traffic, redis, "uid") == {"requests": 7, "errors": 1, "end": 600}
    assert pipe.hmget.call_count == 5
    pipe.execute.side_effect = TimeoutError()
    run(service_access.count_request, redis, "uid", 200)
    assert run(service_access.traffic, redis, "uid") is None


@pytest.mark.parametrize(
    "blocked",
    [
        {"busy": True},
        {"sync": "OutOfSync"},
        {"sync": "Unknown"},
        {"health": "Missing"},
        {"health": "Suspended"},
        {"health": "Progressing"},
        {"operation": "Failed"},
        {"operation": "Error"},
        {"conditions": ["ComparisonError"]},
    ],
)
def test_recovery_requires_settled_gitops(blocked):
    state = dict(busy=False, sync="Synced", health="Degraded", operation="Succeeded")
    assert not releases.automatic_target_ready(state | blocked)
