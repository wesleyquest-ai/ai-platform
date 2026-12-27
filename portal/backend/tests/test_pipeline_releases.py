import json
from contextlib import nullcontext
from datetime import UTC, datetime
from unittest.mock import Mock

import pytest
import yaml
from fastapi import HTTPException

from app.api import pipeline_releases as r

PROJECT = "project-example"
DAG = PROJECT + "-check"
CODE = r.ROOT + "dev/" + DAG + ".py"


def snapshot(rev):
    entry = {
        "source": "airflow-dags",
        "revision": rev * 40,
        "images": {"api": {"private": True, "image": "registry.example/api@sha256:" + rev * 64}},
    }
    return {r.DEV: json.dumps({PROJECT: {"check": entry}}), CODE: f"# version {rev}\n"}


def initial():
    return {
        r.LIVE: yaml.safe_dump_all(
            [
                r.config("airflow-dags", {".airflowignore": "..*", "catalog.json": "{}"}),
                r.config("pipeline-images", {}),
                r.config("pipeline-accounts", {"accounts.json": "{}"}),
            ]
        ),
        r.PREVIOUS: "{}",
        r.PUBLISHERS: json.dumps(
            {
                PROJECT + "/airflow-dags": {
                    "uid": "dev",
                    "images": {"api": {"repository": "registry.example/api", "private": True}},
                }
            }
        ),
        **snapshot("a"),
    }


def test_promote_and_restore_exact_snapshot():
    files = initial()
    first, updates, before = r.plan(files, PROJECT, DAG, "prod", "dev")
    assert before is None and set(updates) == {r.LIVE, r.PORTAL, r.PREVIOUS}
    files.update(updates)
    assert json.loads(yaml.safe_load(files[r.PORTAL])["data"][PROJECT + ".prod.json"]) == {
        "uid": "prod",
        "dags": [DAG],
    }
    with pytest.raises(HTTPException):
        r.plan(files, PROJECT, DAG, "prod", None)
    files.update(snapshot("b"))
    second, changes, before = r.plan(files, PROJECT, DAG, "prod", "dev")
    assert first["target"] == before
    files.update(changes)
    files.update(snapshot("c"))
    with pytest.raises(HTTPException):
        r.plan(files, PROJECT, DAG, "recreated", None)
    restored, changes, before = r.plan(files, PROJECT, DAG, "prod", None)
    assert second["target"] == before
    assert restored["target"] == first["target"]
    assert changes[r.LIVE] == updates[r.LIVE]


@pytest.mark.parametrize(
    "key,old,new",
    [
        (r.DEV, "registry.example", "other.example"),
        (r.DEV, "airflow-dags", "manual"),
        (CODE, "# version a", "pod_task(storage=True)"),
        (r.PUBLISHERS, "dev", "stale"),
    ],
)
def test_invalid_source(key, old, new):
    files = initial()
    files[key] = files[key].replace(old, new)
    with pytest.raises(HTTPException):
        r.plan(files, PROJECT, DAG, "prod", "dev")


def test_only_latest_successful_version(monkeypatch):
    api = Mock()
    monkeypatch.setattr(r.airflow, "session", lambda *_: nullcontext(api))
    dev = ({}, datetime.now(UTC))
    info = {"description": "stamp", "latest_dag_version": {"id": "v2"}}

    def check(version, state):
        api.request.side_effect = [
            info,
            {
                "dag_runs": [
                    {"run_after": dev[1].isoformat(), "state": state, "dag_versions": [{"id": version}]}
                ]
            },
        ]
        r.verify_runtime(dev, None, DAG, "stamp", None)

    check("v2", "success")
    with pytest.raises(HTTPException):
        check("v1", "success")
    with pytest.raises(HTTPException):
        check("v2", "failed")
    api.request.side_effect = [{"description": "stamp"}, {"dag_runs": [{}]}]
    with pytest.raises(HTTPException):
        r.verify_runtime(None, ({}, None), DAG, "target", "stamp")


def test_remove_production_keeps_development_and_revokes_last_dag():
    from app.api import pipeline_controls as controls

    files = initial()
    review, updates, _ = r.plan(files, PROJECT, DAG, "prod", "dev")
    files.update(updates)
    stamp, _, removed = controls.remove(files, PROJECT, "prod", "prod", DAG)
    assert stamp == review["target"]
    assert set(removed) == {r.LIVE, r.PREVIOUS, r.PORTAL}
    bundle, params, accounts = yaml.safe_load_all(removed[r.LIVE])
    assert DAG + ".py" not in bundle["data"]
    assert params["data"][PROJECT + ".images"] == "||"
    assert json.loads(accounts["data"]["accounts.json"])[PROJECT]["dags"] == []
    assert json.loads(yaml.safe_load(removed[r.PORTAL])["data"][PROJECT + ".prod.json"])["dags"] == []
    with pytest.raises(HTTPException):
        controls.remove(files, PROJECT, "prod", "old", DAG)


def test_platform_check_is_not_a_missing_published_dag():
    from app.api import pipeline_controls as c

    files = initial()
    files[CODE] = None
    with pytest.raises(HTTPException) as missing:
        c.remove(files, PROJECT, "dev", "dev", DAG)
    assert missing.value.status_code == 409 and CODE in missing.value.detail
    files[r.DEV] = json.dumps({PROJECT: {"check": {"image": "check"}}})
    with pytest.raises(HTTPException) as platform:
        c.remove(files, PROJECT, "dev", "dev", DAG)
    assert platform.value.status_code == 409 and "Platform checks" in platform.value.detail


def test_remove_development_requires_matching_paused_idle_version(monkeypatch):
    from app.api import pipeline_controls as c

    files = initial()
    account = {"uid": "dev", "dags": [DAG]}
    files.update(
        {
            c.ACCESS: yaml.safe_dump_all(
                [r.config("pipeline-images", {PROJECT + ".uid": "dev"}), {"kind": "Job"}]
            ),
            c.KUSTOMIZE: "    files:\n      - " + DAG + ".py\n",
            c.ACCOUNTS: json.dumps({PROJECT: account}),
            c.BLOCK: "{}",
            c.PORTAL: yaml.safe_dump(
                r.config("pipeline-catalog", {PROJECT + ".json": json.dumps(account)})
            ),
        }
    )
    target, _, updates = c.remove(files, PROJECT, "dev", "dev", DAG)
    assert updates[CODE] is None and DAG not in updates[c.KUSTOMIZE]
    assert json.loads(updates[c.BLOCK]) == {PROJECT: {"check": "dev"}}
    client = Mock()
    monkeypatch.setattr(c.airflow, "session", lambda *_: nullcontext(client))
    for paused, stamp, runs in [(False, target, []), (True, "old", []), (True, target, [{}])]:
        client.request.side_effect = [{"description": stamp, "is_paused": paused}, {"dag_runs": runs}]
        with pytest.raises(HTTPException):
            c.inspect({}, DAG, "delete", target)
    client.request.side_effect = [
        {"description": target, "is_paused": True},
        {"dag_runs": []},
        {"dag_runs": []},
    ]
    assert c.inspect({}, DAG, "delete", target) == target


def test_removal_waits_for_matching_environment_sync(monkeypatch):
    from asyncio import run
    from unittest.mock import AsyncMock

    from app.services import pipeline_monitor as monitor

    monkeypatch.setattr(monitor, "binding", lambda *_: ({"dags": []}, None))
    monkeypatch.setattr(monitor.gitops, "includes_revision", AsyncMock(return_value=False))
    row = {"action": "delete", "dag": DAG, "environment": "dev", "git_commit": "new"}
    app = dict(
        sync="Synced", health="Healthy", operation="Succeeded", revision="old", name="onprem-airflow-dev"
    )
    assert run(monitor.verify_removal(Mock(), row, [app])) == "syncing"
    assert (
        run(monitor.verify_removal(Mock(), row, [dict(app, revision="new", name="onprem-airflow-prod")]))
        == "syncing"
    )
    assert run(monitor.verify_removal(Mock(), row, [dict(app, revision="new")])) == "verified"


def test_prod_delete_review_prevents_stale_or_cross_environment_write(monkeypatch):
    from types import SimpleNamespace as NS
    from unittest.mock import AsyncMock

    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from app.api import pipeline_controls as c
    from app.api.dependencies import Context
    from app.api.pipelines import router
    from app.auth import Principal

    files = initial()
    current, updates, _ = r.plan(files, PROJECT, DAG, "prod", "dev")
    files.update(updates)
    user = Principal(
        id="actor", name="operator", roles={PROJECT: "developer"}, projects=[PROJECT], admin=False
    )
    auth = NS(origin="https://portal.example.test", memberships=Mock(), require_user=lambda: user)
    ctx = Context(
        NS(
            kubernetes_mode="in-cluster",
            gitops_repository="repo",
            gitops_provider="github",
            gitops_write_token=True,
            projects_file=True,
        ),
        auth,
    )
    ctx.definitions = lambda: {PROJECT: NS(production=True)}
    app = FastAPI()
    app.include_router(router(ctx))
    api = Mock()
    info = dict(is_paused=True, description=current["target"])
    api.request.side_effect = lambda suffix="", **kw: {"dag_runs": []} if suffix else info
    monkeypatch.setattr(c.airflow, "session", lambda *_: nullcontext(api))
    monkeypatch.setattr(c.airflow, "connection", lambda *args: ({"uid": "prod", "dags": [DAG]}, None))
    writer = AsyncMock()
    writer.read.return_value = ("a" * 40, files)
    writer.write.return_value = {"commit": "b" * 40}
    monkeypatch.setattr(c.gitops, "writer", lambda *_: nullcontext(writer))
    monkeypatch.setattr(c.pipeline_monitor, "reserve", AsyncMock(return_value="event"))
    monkeypatch.setattr(c.pipeline_monitor, "record", AsyncMock())
    path = f"/projects/{PROJECT}/pipeline-controls/prod/{DAG}/delete"
    with TestClient(app) as client:
        assert client.get(path).status_code == 403
        user.roles[PROJECT] = "owner"
        review = client.get(path).json()
        body = {k: review[k] for k in ("uid", "head", "target")}
        client.headers["origin"] = auth.origin
        assert client.post(path, json=dict(body, confirmation="wrong")).status_code == 409
        body["confirmation"] = DAG
        assert client.post(path, json=dict(body, head="old")).status_code == 409
        info["is_paused"] = False
        assert client.post(path, json=body).status_code == 409
        writer.write.assert_not_awaited()
        info["is_paused"] = True
        assert client.post(path, json=body).json()["operation"] == "event"
        writer.write.assert_awaited_once()
        assert set(writer.write.await_args.args[1]) == {r.LIVE, r.PORTAL, r.PREVIOUS}
