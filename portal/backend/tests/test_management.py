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
        assert (await client.get("/admin/directory/access?subject=test")).status_code == 403
        assert (await client.get("/admin/groups/team/access")).status_code == 403
        assert (await client.get("/admin/audit?export=true")).status_code == 403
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
        summary = (await client.get("/admin/directory?include_groups=false")).json()
        assert summary["has_groups"] and not summary["groups"]
        assert not (await client.get("/admin/audit?actor=unrelated")).json()["items"]
        saved = (await client.get("/admin/directory")).json()["groups"][0]
        profile = (await client.get("/admin/directory/access?subject=test")).json()
        assert profile["last_login_at"] and profile["projects"] == [
            dict(
                project=PROJECT, role="developer", direct=None, groups=[dict(name="team", role="developer")]
            )
        ]
        impact = (await client.get("/admin/groups/team/access")).json()
        assert impact["members"] == [dict(subject="test", username="User", remaining=None)]
        async with db.pool.connection() as conn:
            await conn.execute(
                "INSERT INTO project_members(issuer,subject,project,role) VALUES(%s,'test',%s,'viewer')",
                (db.issuer, PROJECT),
            )
        profile = (await client.get("/admin/directory/access?subject=test")).json()
        assert (
            profile["projects"][0]["direct"] == "viewer" and profile["projects"][0]["role"] == "developer"
        )
        impact = (await client.get("/admin/groups/team/access")).json()
        assert impact["members"][0]["remaining"] == "viewer"
        assert not (await client.get("/admin/directory?unassigned=true&q=User")).json()["users"]
        async with db.pool.connection() as conn:
            await conn.execute(
                "DELETE FROM project_members WHERE issuer=%s AND subject='test'", (db.issuer,)
            )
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
        history = "/admin/audit?category=pipeline&size=2"
        first = (await client.get(history)).json()
        second = (await client.get(history + "&page=2")).json()
        assert first["more"] and not second["more"]
        assert first["items"] + second["items"] == logs

        def cursor(item, direction):
            return dict(
                boundary=item["occurred_at"],
                boundary_id=item["id"],
                direction=direction,
                size=2,
                category="pipeline",
            )

        older = (await client.get("/admin/audit", params=cursor(first["items"][-1], "older"))).json()
        assert older["items"] == second["items"]
        newer = (await client.get("/admin/audit", params=cursor(older["items"][0], "newer"))).json()
        assert newer["items"] == first["items"]
        assert not (await client.get("/admin/audit?end=2001-01-01T00:00:00Z")).json()["items"]
        assert (
            await client.get("/admin/audit?start=2025-01-01T00:00:00Z&end=2024-01-01T00:00:00Z")
        ).status_code == 422
        assert (await client.get("/admin/audit?size=51")).status_code == 422
        filtered = "/admin/audit?category=pipeline&project=" + PROJECT + "&env=dev"
        result = (await client.get(filtered)).json()
        assert [i["action"] for i in result["items"]] == ["pause"]
        assert (await client.get("/admin/audit?event=" + result["items"][0]["id"])).json() == result
        csv = await client.get(filtered + "&export=true&page=2")
        assert csv.headers["content-type"].startswith("text/csv")
        assert "pause" in csv.text and "resume" not in csv.text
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
        report = (await client.get("/admin/report?days=7")).json()
        assert report["items"] and len(report["trend"]) == 7
        assert report["trend"] == [sum(row.values()) for row in report["series"]]
        period = dict(hours=24, window_end=report["as_of"])
        result = await client.get("/activity", params=period)
        assert result.json()["counts"]["total"] == report["trend"][-1]
        assert (await client.get("/activity", params={"window_end": report["as_of"]})).status_code == 422
        assert sum(report["trend"]) == sum(row["total"] for row in report["items"])
        assert (await client.post("/admin/groups", json={**saved, "remove": True})).status_code == 200
        assert not (await client.get("/admin/directory?include_groups=false")).json()["has_groups"]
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


def test_audit_export_escapes_spreadsheet_formulas():
    import csv
    from datetime import UTC, datetime

    from app.api.management_reports import audit_csv

    response = audit_csv(
        [
            dict(
                id="1",
                actor="a",
                username=" =formula",
                project="p",
                category="group",
                target="@name",
                action="change",
                occurred_at=datetime.now(UTC),
                changes={},
            )
        ]
    )
    result = next(csv.DictReader(response.body.decode("utf-8-sig").splitlines()))
    assert result["username"] == "' =formula" and result["target"] == "'@name"
