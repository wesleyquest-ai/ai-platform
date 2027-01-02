"""Exercise the portal HTTP routes and PostgreSQL worker across one service's lifetime."""

import json
import os
from contextlib import asynccontextmanager
from unittest.mock import AsyncMock, Mock
from uuid import uuid4

import httpx
import pytest
from anyio import run
from fastapi import FastAPI
from test_auth import catalog_project
from test_releases import context
from test_services import PROJECT, SPEC

from app.api import promotions, services
from app.api import releases as release_api
from app.catalog import adapter
from app.db import Memberships
from app.integrations import gitops
from app.services import releases, service_operations

ROOT = f"/projects/{PROJECT}"
PROMOTE = ROOT + "/promotions/demo"
DEV = ROOT + "/releases/dev/demo"
PROD = ROOT + "/releases/prod/demo"
RECORD = f"releases/{PROJECT}/demo.json"
NEXT = "sha256:" + "2" * 64


@pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="dedicated PostgreSQL")
def test_register_promote_retry_and_rollback(monkeypatch):
    ctx, user = context()
    ctx.auth.issuer = str(uuid4())
    db = ctx.auth.memberships = Memberships(os.environ["TEST_DATABASE_URL"], ctx.auth.issuer)
    project = catalog_project(PROJECT)
    project["production"] = dict(**project["development"], storageQuota=dict(claims=2, requestsGi=10))
    catalog = {PROJECT: project}
    ctx.definitions = lambda: adapter.validate_python(catalog)
    api = FastAPI()
    for module in (services, release_api, promotions):
        api.include_router(module.router(ctx))

    files = {gitops.CATALOG: json.dumps(catalog)}
    head = "0" * 40
    commits = []

    async def write(expected, updates, *_):
        nonlocal head
        assert expected == head
        commits.append(updates)
        files.update(updates)
        head = f"{len(commits):040x}"
        return {"commit": head}

    @asynccontextmanager
    async def writer(*_):
        yield Mock(
            read=AsyncMock(side_effect=lambda paths: (head, {p: files.get(p) for p in paths})),
            tree_files=AsyncMock(return_value=files),
            write=write,
        )

    production = dict(initial=True, sync="OutOfSync", health="Missing", operation=None)

    def snapshot(settings, project, env, name):
        row = dict(managed=True, busy=False, revision=head, sync="Synced", health="Healthy")
        if env == "prod":
            row.update(production)
        path = promotions.paths(project, name, env)[0]
        return f"{project}-{name}-{env}", env + "-uid", path, env == "dev", row

    monkeypatch.setattr(gitops, "writer", writer)
    monkeypatch.setattr(services, "check_cluster", lambda *_: False)
    monkeypatch.setattr(services.registry, "verify", AsyncMock())
    monkeypatch.setattr(releases, "production_capacity", Mock())
    monkeypatch.setattr(releases, "snapshot", snapshot)
    sync = AsyncMock()
    monkeypatch.setattr(releases, "sync", sync)
    observe = Mock(return_value=({}, True))
    monkeypatch.setattr(service_operations, "observe", observe)

    async def advance(result, phase, failure=None):
        oid = result["operation_id"]
        async with db.pool.connection() as conn:
            await conn.execute(
                "UPDATE service_operations SET checked_at=now()-interval '1 minute' WHERE id=%s", (oid,)
            )
        await service_operations.tick(db, ctx.settings, promotions.first_sync)
        async with db.pool.connection() as conn:
            row = await (
                await conn.execute(
                    "SELECT phase, failure, revision FROM service_operations WHERE id=%s", (oid,)
                )
            ).fetchone()
        assert row == dict(phase=phase, failure=failure, revision=result["revision"])

    async def complete(result):
        await advance(result, "confirm")
        await advance(result, "done")

    async def lifecycle(client):
        async def post(path, payload):
            response = await client.post(path, json=payload)
            assert response.status_code == 200, response.text
            return response.json()

        async def promote():
            preview = (await client.get(PROMOTE)).raise_for_status().json()
            payload = {k: preview[k] for k in ("head", "uid", "production_uid", "digest")}
            if preview["initial"]:
                payload["resources"] = preview["resources"]
            return await post(PROMOTE, dict(**payload, confirmation=preview["application"]))

        async def change(path, action, target):
            plan = (await client.get(path)).raise_for_status().json()
            payload = {k: plan[k] for k in ("head", "uid", "current")}
            return await post(
                path,
                dict(
                    **payload,
                    action=action,
                    target=target,
                    confirmation=f"{PROJECT}-demo-prod" if path == PROD else "",
                ),
            )

        registration = await post(ROOT + "/services/dev", SPEC.model_dump(mode="json"))
        observe.return_value = ({}, "rollout")
        await advance(registration, "rollout")
        assert (await client.get(PROMOTE)).status_code == 409
        observe.return_value = ({}, True)
        await complete(registration)

        first = await promote()
        assert json.loads(files[RECORD])["version"] == "v1.0.0"
        sync.assert_not_awaited()
        await advance(first, "compare")
        sync.assert_awaited_with(ctx.settings, f"{PROJECT}-demo-prod", f"{PROJECT}-prod-apps", head)
        production.update(initial=False, sync="Synced", health="Healthy", operation="Succeeded")
        await complete(first)

        await complete(await change(DEV, "deploy", NEXT))
        second = await promote()
        record = files[RECORD]
        assert json.loads(record)["version"] == "v1.0.1"
        assert json.loads(record)["digest"] == NEXT
        production.update(sync="OutOfSync", operation="Failed")
        failure = "Argo CD sync failed. Review deployment events."
        observe.return_value = ({}, failure)
        await advance(second, "compare", failure)
        assert (await client.get(PROD)).json()["retry"]

        retry = await change(PROD, "retry", NEXT)
        assert retry["revision"] == second["revision"] == head
        assert retry["submitted"]
        sync.assert_awaited_with(ctx.settings, f"{PROJECT}-demo-prod", f"{PROJECT}-prod-apps", head)
        assert len(commits) == 4
        production.update(sync="Synced", operation="Succeeded")
        observe.return_value = ({}, True)
        await complete(retry)
        rollback = await change(PROD, "rollback", SPEC.digest)
        await complete(rollback)
        assert len(commits) == 5
        assert set(commits[-1]) == {promotions.paths(PROJECT, "demo", "prod")[0]}
        assert files[RECORD] == record
        plan = (await client.get(PROD)).json()
        assert plan["current"] == SPEC.digest and not plan["retry"]
        assert [item["action"] for item in plan["history"]] == ["rollback", "retry", "deploy", "deploy"]
        assert (await client.get(DEV)).json()["current"] == NEXT
        assert (await client.get(PROMOTE)).json()["versions"]["patch"] == "v1.0.2"

    async def exercise():
        await db.open()
        try:
            await db.login(user.id, user.name)
            async with db.pool.connection() as conn:
                await conn.execute(
                    "INSERT INTO project_members VALUES (%s,%s,%s,'owner')", (db.issuer, PROJECT, user.id)
                )
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=api),
                base_url=ctx.auth.origin,
                headers={"Origin": ctx.auth.origin},
            ) as client:
                await lifecycle(client)
        finally:
            await db.pool.close()

    run(exercise)
