import asyncio
import os
from unittest.mock import AsyncMock
from uuid import uuid4

import httpx
import pytest
from fastapi import FastAPI
from test_releases import PROJECT, context

from app import catalog
from app.api import activity, management, registries
from app.db import Memberships
from app.services import operations, pipeline_monitor


@pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="requires dedicated test PostgreSQL")
def test_management():
    ctx, user = context()
    ctx.auth.issuer = str(uuid4())
    db = ctx.auth.memberships = Memberships(os.environ["TEST_DATABASE_URL"], ctx.auth.issuer)
    definition = catalog.Definition(
        id=PROJECT,
        name="Lab",
        storageQuota=catalog.DEFAULT_STORAGE,
        development=dict(
            cpuRequestMillis=1000, cpuLimitMillis=2000, memoryRequestMiB=1024, memoryLimitMiB=2048, pods=5
        ),
    )
    ctx.definitions = lambda: {PROJECT: definition}
    app = FastAPI()
    app.include_router(management.router(ctx))
    app.include_router(activity.router(ctx))
    write = AsyncMock(return_value={"commit": "a" * 40})

    async def exercise(client):
        await db.login("test", "User")
        await db.login("admin", "Operator")
        assert (await client.get("/admin/directory")).status_code == 403
        user.admin = True
        user.id = "admin"
        for i in range(51):
            await db.login(f"person-{i}", f"Person {i:02}")
        first = (await client.get("/admin/directory?q=person")).json()
        last = (await client.get("/admin/directory?q=Person&page=2")).json()
        assert first["more"] and len(first["users"]) == 50
        assert not last["more"] and [u["id"] for u in last["users"]] == ["person-50"]
        group = dict(name="team", project=PROJECT, subjects=["test"], role="developer")
        assert (await client.post("/admin/groups", json=group)).status_code == 403
        client.headers["origin"] = ctx.auth.origin
        assert (await client.post("/admin/groups", json=group)).status_code == 200
        assert (await client.post("/admin/groups", json=group)).status_code == 409
        assert not (await client.get("/admin/directory?include_groups=false")).json()["groups"]
        assert not (await client.get("/admin/audit?actor=unrelated")).json()["items"]
        saved = (await client.get("/admin/directory")).json()["groups"][0]
        selection = await client.get(f"/admin/directory?project={PROJECT}&role=developer")
        assert [u["id"] for u in selection.json()["users"]] == ["test"]
        assert not (await client.get(f"/admin/directory?project={PROJECT}&role=owner&q=test")).json()[
            "users"
        ]
        group_events = (await client.get("/admin/audit?category=group&days=1")).json()["items"]
        assert group_events and all(e["category"] == "group" for e in group_events)
        for env, action in (("dev", "pause"), ("prod", "resume"), ("prod", "delete")):
            oid = await pipeline_monitor.reserve(
                db, user, PROJECT, PROJECT + "-train", action, dict(uid=env, target="t", revision="r"), env
            )
            await pipeline_monitor.record(db, oid, "verified")
            logs = (await client.get("/admin/audit?category=pipeline&days=7")).json()["items"]
            assert logs[0]["action"] == action
            assert logs[0]["changes"] == {"operation": str(oid), "environment": env, "state": "verified"}
            result = (await client.get("/activity?operation=" + str(oid))).json()["items"][0]
            assert result["environment"] == env and result["action"] == action
        assert (await db.members(PROJECT, 0))[0].indirect_only
        await registries.persist(db, 0, {}, user.id, "create", "private")
        assert (await client.get("/activity?resource=registry")).json()["items"][0]["service"] == "private"
        user.admin = False
        user.id = "test"
        user.roles = await db.roles("test")
        assert user.roles == {PROJECT: "developer"}
        assert (await client.get("/activity/running?watch=true")).json()["recent"] == []
        user.admin = True
        user.id = "admin"
        updated = definition.model_copy(deep=True)
        updated.development.cpuRequestMillis += 500
        change = catalog.Change(action="update", id=PROJECT, previous=definition, project=updated)
        receipt = await operations.track(db, change, user.id, write)
        write.assert_awaited_once()
        user.admin = False
        user.id = "test"
        assert (await client.get("/activity?resource=project")).json()["items"] == []
        user.admin = True
        user.id = "admin"
        events = (await client.get("/admin/audit?q=update")).json()["items"]
        assert events[0]["changes"]["operation"] == str(receipt["operation_id"])
        assert (await client.get("/admin/report?days=7")).json()["items"]
        assert (await client.post("/admin/groups", json={**saved, "remove": True})).status_code == 200
        assert await db.roles("test") == {}

    async def run():
        await db.open()
        try:
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url=ctx.auth.origin
            ) as client:
                await exercise(client)
        finally:
            await db.pool.close()

    asyncio.run(run())
