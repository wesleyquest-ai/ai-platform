import os
from uuid import uuid4

import httpx
import pytest
from anyio import run
from fastapi import FastAPI, HTTPException
from test_releases import PROJECT, context

from app.api import activity
from app.api.workspaces import record_request
from app.db import Memberships


@pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="dedicated PostgreSQL")
def test_activity_scope_counts_filters_and_workspace_outcomes():
    ctx, user = context()
    db = ctx.auth.memberships = Memberships(os.environ["TEST_DATABASE_URL"], str(uuid4()))
    app = FastAPI()
    app.include_router(activity.router(ctx))

    async def exercise():
        await db.open()
        try:
            async with db.pool.connection() as conn:
                await conn.execute(
                    """INSERT INTO project_changes (issuer,project,actor,kind,definition,failure)
                    VALUES (%s,%s,'another','create','{}','private diagnostic')""",
                    (db.issuer, PROJECT),
                )
                await conn.execute(
                    """INSERT INTO service_operations
                    (issuer,actor,username,project,environment,service,action,target)
                    VALUES (%s,'another','Alice',%s,'prod','api','deploy','{"admin":true}')""",
                    (db.issuer, PROJECT),
                )
            async with record_request(db, user, PROJECT, "create", "training"):
                pass
            with pytest.raises(HTTPException):
                async with record_request(db, user, PROJECT, "stop", "training"):
                    raise HTTPException(409, "private diagnostic")
            async with record_request(db, user, "removed", "delete", "old"):
                pass
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url=ctx.auth.origin
            ) as client:

                async def feed(**params):
                    response = await client.get("/activity", params=params)
                    assert response.status_code == 200, response.text
                    assert "private diagnostic" not in response.text or user.admin
                    return response.json()

                result = await feed(status="Failed")
                assert result["counts"] == dict(total=4, failed=2, running=1, succeeded=1)
                assert len(result["items"]) == 2
                (item,) = (await feed(q="Deploy service", resource="deployment", hours="24"))["items"]
                assert item["service"] == "api" and "target" not in item
                assert not (await feed(service="api", environment="dev"))["items"]
                assert (await feed(service="api", environment="prod"))["items"] == [item]
                user.roles[PROJECT] = "developer"
                assert not (await feed(operation=item["id"]))["items"]
                assert (await feed(project=PROJECT, q="training"))["counts"]["total"] == 2
                user.projects = []
                assert not (await feed())["items"]
                user.admin = True
                assert (await feed())["counts"]["total"] == 5
                assert (await feed(operation=item["id"]))["items"] == [item]
        finally:
            await db.pool.close()

    run(exercise)
