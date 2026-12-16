import asyncio
import json
import os
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock
from uuid import uuid4

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from kubernetes.client.exceptions import ApiException
from test_auth import API, ORIGIN, catalog_project, configured_app, sign_in

from app import catalog, db
from app.integrations import drain, gitops
from app.services import deletions, operations


@pytest.fixture
def anyio_backend():
    return "asyncio"


def test_access_and_confirmation(tmp_path, monkeypatch):
    path = tmp_path / "projects.json"
    project = catalog_project("project-a")
    path.write_text(json.dumps({"project-a": project}))
    app = configured_app(
        projects_file=path,
        kubernetes_mode="in-cluster",
        gitops_repository="example/gitops",
        gitops_write_token="test-token",
    )
    client = TestClient(app, base_url=ORIGIN)
    url = API + "/admin/deletions/project-a"
    payload = {"confirmation": "project-a", "previous": project, "uid": "abc", "stop_workloads": True}
    headers = {"Origin": ORIGIN}
    sign_in(client, roles={"project-a": "owner"})
    assert client.post(url, json=payload, headers=headers).status_code == 403
    assert client.post(url + "/retry", headers=headers).status_code == 403
    assert client.get(API + "/admin/deletions").status_code == 403
    sign_in(client, admin=True)
    assert client.post(url, json=payload).status_code == 403
    assert (
        client.post(url, json={**payload, "confirmation": "project-b"}, headers=headers).status_code == 422
    )
    assert client.post(url, json={**payload, "stop_workloads": False}, headers=headers).status_code == 422
    check = Mock(return_value={"uid": "abc", "claims": 1})
    monkeypatch.setattr(drain, "preview", check)
    assert client.post(url, json=payload, headers=headers).status_code == 409
    check.return_value = {"uid": "changed", "claims": 0}
    assert client.post(url, json=payload, headers=headers).status_code == 409


def test_drain_requires_quota_and_blocks_pvc(monkeypatch):
    api = Mock()
    quota = SimpleNamespace(metadata=SimpleNamespace(name="project-capacity"), status=None)
    claims = []
    monkeypatch.setattr(
        drain,
        "_pages",
        lambda fn, key: iter([quota] if fn == api.list_namespaced_resource_quota else claims),
    )
    obj = SimpleNamespace(metadata=SimpleNamespace(uid="one", name="pod-a", deletion_timestamp=None))
    monkeypatch.setattr(drain, "resources", lambda api: [(api, "pod")])
    monkeypatch.setattr(drain, "inventory", lambda api, key: {"pod": [obj]})
    assert not drain.drain_pass(api, "project-a", stop=True)
    quota.spec = quota.status = SimpleNamespace(hard=dict.fromkeys(drain.BLOCKED, "0"))
    claims.append(object())
    with pytest.raises(HTTPException):
        drain.drain_pass(api, "project-a", stop=True)
    claims.clear()
    assert not drain.drain_pass(api, "project-a", stop=False)
    api.delete_namespaced_pod.assert_not_called()
    assert not drain.drain_pass(api, "project-a", stop=True)
    body = api.delete_namespaced_pod.call_args.kwargs["body"]
    assert body.preconditions.uid == "one" and body.grace_period_seconds is None
    api.delete_namespaced_persistent_volume_claim.assert_not_called()


def test_verify_requires_all_absent(monkeypatch):
    from contextlib import nullcontext

    api = Mock()
    settings = SimpleNamespace(kubernetes_mode="in-cluster", kubeconfig=None)
    job = {"project": "project-a", "phase": "verify", "namespace_uid": "uid"}
    monkeypatch.setattr(drain, "_core_api", lambda *_: nullcontext(api))
    api.read_namespace.return_value.metadata.uid = "new"
    with pytest.raises(HTTPException):
        drain.observe(settings, job)
    api.read_namespace.side_effect = ApiException(status=403)
    with pytest.raises(ApiException):
        drain.observe(settings, job)
    api.read_namespace.side_effect = ApiException(status=404)
    monkeypatch.setattr(drain, "policy_objects", lambda *_: [{}, None])
    assert not drain.observe(settings, job)
    monkeypatch.setattr(drain, "policy_objects", lambda *_: [None, None])
    assert drain.observe(settings, job)


@pytest.mark.anyio
@pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="requires dedicated test PostgreSQL")
async def test_deletion_across_replicas(tmp_path, monkeypatch):
    issuer = "https://test/" + str(uuid4())
    store, other = [db.Memberships(os.environ["TEST_DATABASE_URL"], issuer) for _ in range(2)]
    await asyncio.gather(store.open(), other.open())
    try:
        key = "project-a"
        path = tmp_path / "projects.json"
        path.write_text(json.dumps({k: catalog_project(k) for k in (key, "project-b")}))
        projects = catalog.read(path)
        settings = SimpleNamespace(
            gitops_provider="github",
            projects_file=path,
            gitops_repository="example/gitops",
            gitops_write_token="fake",
        )
        await store.login("dev", "developer")
        add = db.Edit(action="add", username="developer")
        await store.edit(key, "admin", True, add)
        confirm = deletions.Confirm(
            confirmation=key, uid="uid", previous=projects[key], stop_workloads=True
        )
        monkeypatch.setattr(
            drain, "preview", lambda *_: {"uid": "uid", "claims": 0, "workloads": {"pod": 2}}
        )
        with pytest.raises(HTTPException, match="last project"):
            await deletions.enqueue(store, key, "admin", confirm, settings, {key: projects[key]})
        await deletions.enqueue(store, key, "admin", confirm, settings, projects)
        with pytest.raises(HTTPException, match="already recorded"):
            await deletions.enqueue(other, key, "admin", confirm, settings, projects)
        assert await other.roles("dev") == {}
        assert len(await other.members(key, 0)) == 1
        with pytest.raises(HTTPException, match="deletion has started"):
            await other.edit(key, "admin", True, add)

        async def job():
            return (await deletions.history(store))["jobs"][0]

        monkeypatch.setattr(drain, "observe", Mock(return_value=True))
        started = asyncio.Event()
        resume = asyncio.Event()

        async def commit(*args, **kwargs):
            started.set()
            await resume.wait()
            return {"commit": "sha"}

        record = AsyncMock(side_effect=commit)
        monkeypatch.setattr(gitops, "commit", record)
        first = asyncio.create_task(deletions.tick(store, settings))
        await asyncio.wait_for(started.wait(), timeout=5)
        await asyncio.wait_for(deletions.tick(other, settings), timeout=3)
        resume.set()
        await first
        assert record.await_count == 1 and (await job())["phase"] == "drain"
        drain.observe.side_effect = HTTPException(409, "PVC present")
        await deletions.tick(other, settings)
        assert (await job())["state"] == "DeleteFailed"
        assert await operations.holds(other) == {key: projects[key]}
        await deletions.retry(store, key, "admin")
        drain.observe.side_effect = None
        for phase in ["release", "purge", "verify"]:
            await deletions.tick(other, settings)
            assert (await job())["phase"] == phase
        assert [c.kwargs["step"] for c in record.await_args_list] == ["freeze", "release", "purge"]
        path.write_text(json.dumps({"project-b": catalog_project("project-b")}))
        (tmp_path / "deleted.json").write_text(json.dumps([key]))
        drain.observe.return_value = False
        await deletions.tick(store, settings)
        assert len(await store.members(key, 0)) == 1
        assert await operations.holds(other) == {key: projects[key]}
        drain.observe.return_value = True
        await deletions.tick(other, settings)
        assert (await job())["state"] == "Deleted"
        assert await operations.holds(other) == {}
        assert await store.members(key, 0) == []
        assert (await deletions.history(store))["events"][0]["phase"] == "done"
    finally:
        await asyncio.gather(store.pool.close(), other.pool.close())


def test_automation_preflight(monkeypatch):
    argo = Mock()
    monkeypatch.setattr(drain.client, "CustomObjectsApi", lambda _: argo)

    def spec(path, prune=True, empty=False):
        return {
            "spec": {
                "source": {"path": path},
                "syncPolicy": {"automated": {"prune": prune, "allowEmpty": empty}},
            }
        }

    for invalid in [spec("unknown"), spec("projects", False), spec("projects", True, True)]:
        argo.get_namespaced_custom_object.return_value = invalid
        with pytest.raises(HTTPException):
            drain.require_automation(Mock())
    argo.get_namespaced_custom_object.side_effect = [
        spec("projects"),
        spec("clusters/onprem/project-policies"),
    ]
    drain.require_automation(Mock())
