import json
import os
import uuid
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException
from starlette.requests import Request

from app import db
from app.core.auth import Authentication, OIDCSettings, Principal


@pytest.fixture
def anyio_backend():
    return "asyncio"


@pytest.mark.anyio
async def test_old_group_claim_and_stale_session_cannot_grant_access():
    auth = Authentication(OIDCSettings())
    user = Principal.from_claims({"sub": "tester", "groups": ["/projects/project-a"]})
    assert not user.can_read("project-a")
    user.projects = ["project-a"]
    token = await auth.sessions.add(user)
    request = Request({"type": "http", "headers": [(b"cookie", f"{auth.session_cookie}={token}".encode())]})
    assert not (await auth.user(request)).can_read("project-a")
    auth.memberships = AsyncMock()
    auth.memberships.roles.side_effect = [{"project-a": "viewer"}, {}]
    assert (await auth.user(request)).can_read("project-a")
    assert not (await auth.user(request)).can_read("project-a")


@pytest.mark.anyio
@pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="requires dedicated test PostgreSQL")
async def test_first_login_and_project_roles():
    issuer = "https://test/" + str(uuid.uuid4())
    store = db.Memberships(os.environ["TEST_DATABASE_URL"], issuer)
    await store.open()
    try:
        project = "project-a"
        assert await store.members(project, 0) == []
        add = db.Edit(action="add", username="dev", role="developer")
        with pytest.raises(HTTPException, match="Unknown user"):
            await store.edit(project, "admin", True, add)
        await store.login("d", "dev")
        assert await store.roles("d") == {}
        await store.edit(project, "admin", True, add)
        assert await store.roles("d") == {project: "developer"}
        await store.login("o", "owner")
        await store.edit(project, "admin", True, db.Edit(action="add", username="owner", role="owner"))
        await store.edit(
            project,
            "o",
            False,
            db.Edit(action="update", username="dev", member_id="d", role="viewer", previous="developer"),
        )
        assert await store.roles("d") == {project: "viewer"}
        with pytest.raises(HTTPException, match="Only platform administrators"):
            await store.edit(
                project,
                "o",
                False,
                db.Edit(action="update", username="dev", member_id="d", role="owner", previous="viewer"),
            )
        with pytest.raises(HTTPException, match="Project owner"):
            await store.edit(project, "d", False, db.Edit(action="add", username="owner"))
        await store.edit(
            project, "o", False, db.Edit(action="remove", username="dev", member_id="d", previous="viewer")
        )
        assert await store.roles("d") == {}
        await store.login("d", "dev")
        assert await store.roles("d") == {}
        assert len(await store.members(project, 0)) == 1
        async with store.pool.connection() as conn:
            row = await conn.execute(
                "SELECT count(*) AS n FROM membership_events WHERE issuer=%s", (issuer,)
            )
            assert (await row.fetchone())["n"] == 4
        await store.remove_deleted_grants({"project-b"})
        assert len(await store.members(project, 0)) == 1
        await store.remove_deleted_grants({project})
        await store.remove_deleted_grants({project})
        assert await store.members(project, 0) == []
        async with store.pool.connection() as conn:
            row = await conn.execute(
                "SELECT count(*) AS n FROM membership_events WHERE issuer=%s", (issuer,)
            )
            assert (await row.fetchone())["n"] == 5
    finally:
        await store.pool.close()


@pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="requires dedicated test PostgreSQL")
def test_membership_api_across_replicas(tmp_path):
    from fastapi.testclient import TestClient

    from app.main import Settings, create_app

    issuer = "https://localhost/realms/" + str(uuid.uuid4())
    origin = "https://localhost"
    path = tmp_path / "projects.json"
    path.write_text(
        json.dumps(
            {
                "project-c": {
                    "id": "project-c",
                    "name": "Project C",
                    "development": {
                        "cpuRequestMillis": 500,
                        "cpuLimitMillis": 1000,
                        "memoryRequestMiB": 512,
                        "memoryLimitMiB": 1024,
                        "pods": 2,
                    },
                }
            }
        )
    )
    settings = Settings(
        _env_file=None,
        database_url=os.environ["TEST_DATABASE_URL"],
        origin=origin,
        oidc_issuer=issuer,
        oidc_client_id="test",
        oidc_client_secret="test",
        projects_file=path,
        kubernetes_mode="in-cluster",
    )

    def authenticate(client, subject, admin=False):
        auth = client.app.state.authentication
        client.portal.call(auth.memberships.login, subject, subject)
        user = Principal(id=subject, name=subject, admin=admin)
        client.cookies.set(auth.session_cookie, client.portal.call(auth.sessions.add, user))

    url = "/api/v1/admin/projects/project-c/members"
    session = "/api/v1/auth/session"
    headers = {"Origin": origin}
    with (
        TestClient(create_app(settings), base_url=origin) as admin,
        TestClient(create_app(settings), base_url=origin) as other,
    ):
        authenticate(admin, "operator", True)
        authenticate(other, "alice")
        prefs = "/api/v1/me/projects"
        target = prefs + "/project-c"
        star = {"action": "favorite"}
        assert other.get(prefs).json() == {}
        assert other.post(target, headers=headers, json=star).status_code == 404
        for route in (
            "workspaces",
            "overview/summary",
            "overview/services",
            "overview/resources",
            "overview/activities",
        ):
            assert admin.get("/api/v1/" + route).status_code == 404
        assert other.get(url).status_code == 403
        edit = {"action": "add", "username": "alice", "role": "owner"}
        assert admin.post(url, json=edit).status_code == 403
        assert admin.post(url, json=edit, headers=headers).status_code == 200
        assert other.get(session).json()["user"]["roles"] == {"project-c": "owner"}
        assert other.get(url).status_code == 200
        assert other.get(url + "?q=LIC&role=owner").json()[0]["username"] == "alice"
        assert other.get(url + "?q=bob").json() == []
        assert other.get(url + "?role=developer").json() == []
        assert other.get("/api/v1/admin/users?q=alice").status_code == 403
        assert other.post(target, json=star).status_code == 403
        assert other.post(target, json=star, headers=headers).status_code == 200
        assert other.post(target, json={"action": "visit"}, headers=headers).status_code == 200
        meta = other.get(prefs).json()["project-c"]
        assert meta["favorite"] and meta["visited_at"] and meta["members"] == 1
        assert not admin.get(prefs).json()["project-c"]["favorite"]
        assert other.post(target, json={"action": "unfavorite"}, headers=headers).status_code == 200
        assert other.get(prefs).json()["project-c"]["visited_at"] == meta["visited_at"]
        edit.update(action="update", member_id="alice", previous="owner", role="viewer")
        assert other.post(url, json=edit, headers=headers).status_code == 403
        assert admin.post(url, json=edit, headers=headers).status_code == 200
        assert other.get(url).status_code == 403
        assert admin.post(url, json=edit, headers=headers).status_code == 409
        path.write_text("{}")
        assert other.get(session).json()["user"]["projects"] == []
        assert admin.get(url).status_code == 404
        assert other.get(prefs).json() == {}


@pytest.mark.anyio
@pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="requires dedicated test PostgreSQL")
async def test_migration_ledger_is_verified_before_commit(tmp_path, monkeypatch):
    from psycopg import AsyncConnection
    from psycopg.rows import dict_row

    first = tmp_path / "001_example.sql"
    first.write_text("CREATE TEMP TABLE example (id int)")
    second = tmp_path / "002_bad.sql"
    second.write_text("DELETE FROM portal_migrations")
    async with await AsyncConnection.connect(os.environ["TEST_DATABASE_URL"], row_factory=dict_row) as conn:
        await conn.execute("CREATE TEMP TABLE portal_migrations (version text PRIMARY KEY)")
        monkeypatch.setattr(db, "migrations", lambda: [first])
        await db.apply_migrations(conn)
        await db.apply_migrations(conn)
        monkeypatch.setattr(db, "migrations", lambda: [first, second])
        with pytest.raises(RuntimeError, match="001_example.sql"):
            async with conn.transaction():
                await db.apply_migrations(conn)
        assert await db.applied_versions(conn) == {first.name}


@pytest.mark.anyio
@pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="requires dedicated test PostgreSQL")
async def test_periodic_scan_ownership_and_recovery():
    import asyncio

    from app.services import periodic

    store = db.Memberships(os.environ["TEST_DATABASE_URL"], str(uuid.uuid4()))
    await store.open()
    try:
        owners = [uuid.uuid4() for _ in range(3)]
        winners = await asyncio.gather(*(periodic.claim(store, "test", owner) for owner in owners))
        assert sum(winners) == 1
        old = owners[winners.index(True)]
        async with store.pool.connection() as conn:
            await conn.execute(
                "UPDATE portal_background_jobs SET due_at=now() WHERE issuer=%s", (store.issuer,)
            )
        new = uuid.uuid4()
        assert await periodic.claim(store, "test", new)
        assert not await periodic.extend(store, "test", old, completed=True)
        assert await periodic.extend(store, "test", new)
        assert await periodic.extend(store, "test", new, completed=True)
        assert not await periodic.claim(store, "test", old)
    finally:
        await store.pool.close()


@pytest.mark.anyio
async def test_identity_guard_fails_before_reconciliation():
    from contextlib import nullcontext
    from unittest.mock import Mock

    store = db.Memberships("postgresql://localhost", "https://new.example.org")
    conn = AsyncMock()
    store.pool = Mock()
    store.pool.connection.return_value = nullcontext(conn)
    conn.execute.return_value.fetchone.return_value = {"mismatch": True}
    with pytest.raises(RuntimeError, match="workspace ownership"):
        await store.check_identity()
    assert conn.execute.call_args.args[1] == (store.issuer, store.issuer)
    conn.execute.return_value.fetchone.return_value = {"mismatch": False}
    await store.check_identity()
