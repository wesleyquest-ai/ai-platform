import json
import os
from contextlib import nullcontext
from types import SimpleNamespace as NS
from unittest.mock import AsyncMock, Mock
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from test_auth import API, ORIGIN, catalog_project, configured_app

from app.api import service_settings
from app.core.auth import Principal
from app.services import service_operations as ops


def test_live_checks(monkeypatch):
    api = Mock()
    monkeypatch.setattr(ops, "_core_api", lambda *_: nullcontext(api))
    monkeypatch.setattr(ops.client, "CustomObjectsApi", lambda _: api)
    monkeypatch.setattr(ops.client, "AppsV1Api", lambda _: api)
    monkeypatch.setattr(ops, "_pages", lambda method, ns: method())
    job = dict(
        project="project-a",
        service="test",
        environment="prod",
        target={"uid": "123"},
        action="delete",
        revision="a",
    )
    settings = NS(kubernetes_mode="", kubeconfig=None, gitops_web_url="")
    api.get_namespaced_custom_object.side_effect = ops.client.ApiException(status=404)
    api.list_namespaced_deployment.return_value = []
    api.list_namespaced_service.return_value = []
    pod = NS(
        metadata=NS(labels={"app.kubernetes.io/name": "test"}, deletion_timestamp=None),
        status=NS(conditions=[NS(type="Ready", status="True")]),
    )
    api.list_namespaced_pod.return_value = [pod]

    def result():
        return ops.observe(settings, job)[1]

    assert result() == "rollout"
    api.list_namespaced_pod.return_value = []
    assert result() is True
    api.get_namespaced_custom_object.side_effect = ops.client.ApiException(status=403)
    with pytest.raises(ops.client.ApiException):
        result()
    api.get_namespaced_custom_object.side_effect = None
    api.get_namespaced_custom_object.return_value = {"metadata": {"uid": "123"}}
    row = dict(sync="Synced", health="Healthy", operation="Succeeded", managed=True, revision="a")
    monkeypatch.setattr(ops.deployments, "service", lambda *_: row)
    job["action"] = "register"
    assert result() is True
    row["conditions"] = ["ComparisonError"]
    assert result() == "compare"
    row["conditions"] = []
    job.update(action="configure", target=dict(uid="123", cpu=150, memory=192, replicas=1))
    amounts = {"cpu": "150m", "memory": "192Mi"}
    container = NS(name="app", image="repo@sha256:d", resources=NS(requests=amounts, limits=amounts))
    dep = NS(
        metadata=NS(name="test", generation=2, deletion_timestamp=None),
        spec=NS(replicas=1, template=NS(spec=NS(containers=[container]))),
        status=NS(
            observed_generation=1,
            conditions=[],
            replicas=1,
            updated_replicas=1,
            available_replicas=1,
            ready_replicas=1,
        ),
    )
    api.list_namespaced_deployment.return_value = [dep]
    api.list_namespaced_pod.return_value = [pod]
    api.list_namespaced_service.return_value = [NS(metadata=NS(name="test", deletion_timestamp=None))]
    assert result() == "rollout"
    dep.status.observed_generation = 2
    assert result() is True
    amounts["cpu"] = "100m"
    assert result() == "compare"
    job.update(action="rollback", target={"digest": "sha256:old"})
    assert result() == "compare"
    container.image = "repo@sha256:old"
    assert result() is True

    # A retry can initially see the failed operation for the same Git revision.
    row.update(sync="OutOfSync", operation="Failed")
    sync_result = {"revision": "previous"}
    api.get_namespaced_custom_object.return_value["status"] = {
        "operationState": {"syncResult": sync_result}
    }
    assert result() == "compare"
    sync_result["revision"] = job["revision"]
    assert result() == "Argo CD sync failed. Review deployment events."
    job["action"] = "retry"
    assert result() == "compare"
    row.update(sync="Synced", operation="Succeeded")
    assert result() is True


@pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="dedicated PostgreSQL")
def test_history(tmp_path, monkeypatch):
    file = tmp_path / "projects.json"
    key = "project-a"
    file.write_text(json.dumps({key: catalog_project(key)}))
    app = configured_app(
        projects_file=file,
        oidc_issuer="https://localhost/" + str(uuid4()),
        database_url=os.environ["TEST_DATABASE_URL"],
        kubernetes_mode="in-cluster",
        gitops_repository="example/gitops",
        gitops_write_token="secret",
    )
    auth = app.state.authentication
    store = auth.memberships
    submit = AsyncMock(return_value={"revision": "b" * 40, "submitted": True})
    monkeypatch.setattr(service_settings, "manage", submit)
    monkeypatch.setattr(ops, "observe", lambda *_: ({"Pods": "Absent"}, True))
    url = API + "/service-operations"
    with TestClient(app, base_url=ORIGIN) as client:

        def login(admin):
            actor = Principal(id="owner" if admin else "other", name="tester", admin=admin)
            client.cookies.set(auth.session_cookie, client.portal.call(auth.sessions.add, actor))

        login(True)
        response = client.post(
            API + "/projects/project-a/services/dev/test/settings",
            headers={"Origin": ORIGIN},
            json=dict(action="delete", uid="123", head="a" * 40, confirmation="project-a-test-dev"),
        )
        assert response.status_code == 200, response.text
        oid = response.json()["operation_id"]
        path = url + "/" + oid
        assert client.get(url).json()["items"][0]["status"] == "Running"

        history = url + "/history?project=project-a&environment=dev&service=test"
        entry = client.get(history).json()["items"][0]
        assert entry["id"] == oid and entry["target"] == {}
        assert client.get(history + "2").json()["items"] == []

        async def advance():
            async with store.pool.connection() as conn:
                await conn.execute(
                    "UPDATE service_operations SET checked_at=now()-interval '1 minute' WHERE id=%s", (oid,)
                )
            await ops.tick(store, None)

        client.portal.call(advance)
        assert client.get(path).json()["op"]["phase"] == "confirm"
        client.portal.call(advance)
        result = client.get(path).json()
        assert result["op"]["status"] == "Succeeded"
        assert [e["phase"] for e in result["events"]] == [
            "access",
            "commit",
            "compare",
            "rollout",
            "confirm",
            "done",
        ]
        login(False)
        assert client.get(history).json()["items"] == []
        assert client.get(path).status_code == 404
        assert client.get(url).json()["items"] == []


@pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="dedicated PostgreSQL")
@pytest.mark.parametrize("first", [True, False])
def test_recover_pending_commit_without_resubmission(monkeypatch, first):
    from asyncio import run

    from fastapi import HTTPException

    from app.db import Memberships

    store = Memberships(os.environ["TEST_DATABASE_URL"], str(uuid4()))
    ctx = NS(auth=NS(memberships=store))
    submit = AsyncMock(side_effect=ops.git_confirmation.Unconfirmed())
    check = AsyncMock(return_value="b" * 40)
    monkeypatch.setattr(ops.gitops, "confirmed_revision", check)
    sync = AsyncMock()

    async def exercise():
        await store.open()
        try:
            args = (
                ctx,
                NS(id="user", name="user"),
                "project-a",
                "prod" if first else "dev",
                "api",
                "promote" if first else "deploy",
                {"first": first},
                submit,
            )
            with pytest.raises(ops.git_confirmation.Unconfirmed):
                await ops.track(*args)
            with pytest.raises(HTTPException) as duplicate:
                await ops.track(*args)
            assert duplicate.value.status_code == 409
            async with store.pool.connection() as conn:
                await conn.execute(
                    """UPDATE service_operations SET started_at=now()-interval '3 minutes',
                checked_at=now()-interval '1 minute' WHERE issuer=%s""",
                    (store.issuer,),
                )
            await ops.tick(store, None, sync)
            async with store.pool.connection() as conn:
                job = await (
                    await conn.execute("SELECT * FROM service_operations WHERE issuer=%s", (store.issuer,))
                ).fetchone()
            check.assert_awaited_once_with(None, job["id"])
            assert job["revision"] == "b" * 40
            assert bool(job["failure"]) == first
            assert job["phase"] == ("commit" if first else "compare")
            sync.assert_not_awaited()
            submit.assert_awaited_once()
        finally:
            await store.pool.close()

    run(exercise())
