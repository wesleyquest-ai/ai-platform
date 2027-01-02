import json
import os
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock
from uuid import uuid4

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from test_auth import API, ORIGIN, catalog_project, configured_app
from urllib3 import HTTPResponse

from app.core.auth import Principal
from app.integrations import gitops, kubernetes, trace
from app.services import operations


def test_project_capacity_with_live_client_tracing(monkeypatch):
    # Keep real Kubernetes request dispatch. Only replace config loading and network I/O.
    def configure(*, client_configuration):
        client_configuration.host = "https://cluster.test"
        client_configuration.api_key["authorization"] = "Bearer secret"

    def respond(self, method, url, **kwargs):
        return HTTPResponse(
            status=200,
            headers={"Content-Type": "application/json"},
            body=b'{"apiVersion":"v1","kind":"NodeList","metadata":{},"items":[]}',
        )

    monkeypatch.setattr(kubernetes.config, "load_incluster_config", configure)
    monkeypatch.setattr("urllib3.PoolManager.request", respond)
    with trace.capture() as calls:
        assert kubernetes.list_nodes("in-cluster", None) == []
    assert len(calls) == 1
    assert calls[0]["path"] == "/api/v1/nodes"
    assert calls[0]["method"] == "GET"
    assert calls[0]["status"] == 200
    assert "secret" not in str(calls)


def test_capture_excludes_credentials():
    client = Mock()
    client.request.return_value.status = 202
    with trace.capture() as calls:
        trace.instrument(client)
        client.request(
            "DELETE",
            "https://secret@example.test/api/pods/foo?token=secret",
            headers={"Authorization": "secret"},
            body="secret",
        )
    assert calls[0]["status"] == 202 and calls[0]["path"] == "/api/pods/foo"
    assert "secret" not in str(calls)


@pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="requires dedicated test PostgreSQL")
def test_operations_api(tmp_path, monkeypatch):
    file = tmp_path / "projects.json"
    key = "project-a"
    old = catalog_project(key)
    new = {**old, "name": "Updated", "description": "수요 예측"}
    file.write_text(json.dumps({key: old}))
    app = configured_app(
        projects_file=file,
        oidc_issuer="https://localhost/" + str(uuid4()),
        database_url=os.environ["TEST_DATABASE_URL"],
        kubernetes_mode="in-cluster",
        gitops_repository="example/gitops",
        gitops_write_token="secret",
    )
    auth = app.state.authentication
    api = API + "/admin/operations"
    settings = SimpleNamespace(projects_file=file, kubernetes_mode="in-cluster", kubeconfig=None)
    commit = AsyncMock(return_value={"commit": "abc", "url": "https://example.test"})
    monkeypatch.setattr(gitops, "commit", commit)
    quota = Mock(return_value="Updating")
    monkeypatch.setattr(kubernetes, "quota_status", quota)
    with TestClient(app, base_url=ORIGIN) as client:

        def login(admin):
            actor = Principal(id="test", name="operator", admin=admin)
            client.portal.call(auth.memberships.login, "test", "operator")
            client.cookies.set(auth.session_cookie, client.portal.call(auth.sessions.add, actor))

        login(True)

        def update():
            return client.post(
                API + "/admin/projects",
                headers={"Origin": ORIGIN},
                json={"id": key, "action": "update", "previous": old, "project": new},
            )

        commit.side_effect = HTTPException(409, "secret")
        assert update().status_code == 409
        failed = client.get(api + "?status=Failed")
        assert "secret" not in failed.text and len(failed.json()["items"]) == 1
        commit.side_effect = None
        oid = update().json()["operation_id"]
        page = client.get(api + "?kind=update&hours=24&status=Running").json()
        assert page["counts"] == {"total": 2, "running": 1, "succeeded": 0, "failed": 1}
        assert [item["id"] for item in page["items"]] == [oid]
        assert client.get(api + "?kind=delete").json()["counts"]["total"] == 0
        assert client.get(api + "?hours=0").status_code == 422
        url = api + "/" + oid
        assert client.get(api + "?latest=true").json()["items"][0]["id"] == oid
        assert client.get(api + "?q=operator&status=Running").json()["items"][0]["username"] == "operator"
        events = client.get(url + "/events").json()["items"]
        assert [e["phase"] for e in events] == ["requested", "sync"]
        client.portal.call(operations.tick, auth.memberships, settings)
        quota.assert_not_called()
        file.write_text(json.dumps({key: new}))
        client.portal.call(operations.tick, auth.memberships, settings)
        assert client.get(url).json()["status"] == "Running"
        quota.return_value = "Active"
        client.portal.call(operations.tick, auth.memberships, settings)
        assert client.get(url).json()["status"] == "Succeeded"
        assert client.get(api + "?project=project-b").json()["items"] == []
        assert client.get(API + "/me/projects").json()[key]["description"] == "수요 예측"
        delta = client.get(url + "/events?after=" + str(events[-1]["id"])).json()["items"]
        assert [e["phase"] for e in delta] == ["done"]
        # The delete timeline is sourced from the original deletion tables.
        from app import catalog
        from app.integrations import drain
        from app.services import deletions

        file.write_text(json.dumps({key: new, "project-b": catalog_project("project-b")}))
        monkeypatch.setattr(
            drain, "preview", lambda *_: {"uid": "uid", "claims": 0, "workloads": {"pod": 1}}
        )
        confirm = deletions.Confirm(confirmation=key, previous=new, uid="uid", stop_workloads=True)
        result = client.portal.call(
            deletions.enqueue,
            auth.memberships,
            key,
            "test",
            confirm,
            SimpleNamespace(gitops_repository="org/repo", gitops_write_token="test"),
            catalog.read(file),
        )
        url = api + "/" + str(result["operation_id"])
        assert client.get(url).json()["kind"] == "delete"
        assert client.get(url + "/events").json()["items"][0]["detail"] == "pod × 1"
        assert client.get(API + "/admin/projects").json()["holds"] == {key: new}
        login(False)
        for path in (api, url, url + "/events"):
            assert client.get(path).status_code == 403


@pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="dedicated PostgreSQL")
def test_pending_project_commit(monkeypatch):
    import asyncio

    from app.db import Memberships
    from app.integrations import git_confirmation

    store = Memberships(os.environ["TEST_DATABASE_URL"], str(uuid4()))
    change = SimpleNamespace(
        id="project-a", action="create", project=SimpleNamespace(model_dump=lambda: {})
    )
    submit = AsyncMock(side_effect=git_confirmation.Unconfirmed())
    check = AsyncMock(side_effect=[None, "c" * 40])
    monkeypatch.setattr(gitops, "confirmed_revision", check)

    async def exercise():
        await store.open()
        try:
            with pytest.raises(git_confirmation.Unconfirmed):
                await operations.track(store, change, "user", submit)
            with pytest.raises(HTTPException) as error:
                await operations.track(store, change, "user", submit)
            assert error.value.status_code == 409
            for phase in ("commit", "sync"):
                async with store.pool.connection() as conn:
                    await conn.execute(
                        """UPDATE project_changes SET started_at=now()-interval '3 minutes',
                     updated_at=now()-interval '1 minute' WHERE issuer=%s""",
                        (store.issuer,),
                    )
                await operations.tick(store, None)
                async with store.pool.connection() as conn:
                    row = await (
                        await conn.execute("SELECT * FROM project_changes WHERE issuer=%s", (store.issuer,))
                    ).fetchone()
                assert row["phase"] == phase and not row["failure"]
            assert row["revision"] == "c" * 40
            submit.assert_awaited_once()
        finally:
            await store.pool.close()

    asyncio.run(exercise())
