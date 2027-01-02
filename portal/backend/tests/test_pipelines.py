import json
from contextlib import nullcontext
from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock
from uuid import uuid4

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.applications import router as applications_router
from app.api.dependencies import Context
from app.api.pipelines import router
from app.core.auth import Principal
from app.integrations import airflow

PROJECT = "project-lab"
DAG = PROJECT + "-data-check"
BASE = f"/projects/{PROJECT}/pipelines"
RUNS = BASE + "/" + DAG + "/runs"
RUN = RUNS + "/manual__x"
ORIGIN = "https://example.test"
HEADERS = {"Origin": ORIGIN}
LOG = RUN + "/logs?task=write&attempt=1"
ROW = {
    "dag_run_id": "manual__x",
    "state": "success",
    "run_after": "2026-06-02T00:00:00Z",
    "conf": {"secret": "hidden"},
}


@pytest.fixture
def portal(tmp_path, monkeypatch):
    user = Principal(
        id="alice", name="Alice", roles={PROJECT: "developer"}, projects=[PROJECT], admin=False
    )
    ctx = Context(
        SimpleNamespace(
            pipelines_dir=tmp_path,
            kubernetes_mode="in-cluster",
            kubeconfig=None,
            origin=httpx.URL(ORIGIN),
        ),
        SimpleNamespace(require_user=lambda: user, origin=ORIGIN),
    )
    ctx.definitions = lambda: {PROJECT: SimpleNamespace(production=True)}
    meta = SimpleNamespace(
        uid="live", creation_timestamp=datetime(2026, 6, 1, tzinfo=UTC), deletion_timestamp=None
    )
    api = Mock()
    api.read_namespace.return_value.metadata = meta
    monkeypatch.setattr(airflow.kubernetes, "_core_api", lambda *_: nullcontext(api))
    path = tmp_path / PROJECT
    path.write_text(
        json.dumps(
            dict(
                uid="live",
                username="svc",
                password=str(uuid4()),
                dags=[DAG],
                url="https://airflow.dev.example.test",
            )
        )
    )
    conn = AsyncMock()
    conn.execute.return_value.fetchone.return_value = {"id": uuid4()}
    ctx.auth.memberships = Mock(issuer="test")
    ctx.auth.memberships.pool.connection.return_value = nullcontext(conn)
    app = FastAPI()
    ctx.settings.service_urls = {
        "mlflow": "https://mlflow.example.test",
        "langfuse": "https://bad.test/?token=x",
    }
    ctx.settings.grafana_namespace_dashboard = None
    ctx.settings.argocd_url = None
    app.include_router(applications_router(ctx))
    app.include_router(router(ctx))
    client = TestClient(app)
    calls = []
    replies = {
        "token": {"access_token": "test-token"},
        DAG: {"is_paused": False},
        "dagRuns": {"dag_runs": [ROW, dict(ROW, run_after="2025-01-01T00:00:00Z")]},
        "manual__x": ROW,
        "taskInstances": {
            "total_entries": 1,
            "task_instances": [dict(task_id="write", state=None, try_number=1, map_index=-1)],
        },
        "1": b'{"event":"::group::Log message source details"}\n{"event":"hidden"}\n'
        b'{"event":"::endgroup::"}\n{"event":"PROJECT_WRITE_OK"}\n{"event":"token=hidden"}\n',
    }

    def upstream(request):
        calls.append(request)
        if request.url.path != "/auth/token":
            assert request.headers["authorization"] == "Bearer test-token"
        if request.url.path.endswith("/dagRuns") and request.method == "POST":
            return httpx.Response(200, json=ROW)
        if request.method == "PATCH":
            assert request.url.params["update_mask"] == "is_paused"
            replies[DAG].update(json.loads(request.content))
        reply = replies[request.url.path.split("/")[-1]]
        if isinstance(reply, bytes):
            return httpx.Response(200, content=reply)
        if isinstance(reply, int):
            return httpx.Response(reply, text="hidden")
        return httpx.Response(200, json=reply)

    original = httpx.Client
    monkeypatch.setattr(
        airflow.httpx, "Client", lambda **kw: original(transport=httpx.MockTransport(upstream), **kw)
    )
    yield client, user, calls, replies, meta, path
    client.close()


def test_scoped_history_tasks_and_logs(portal):
    client, _, calls, *_ = portal
    assert client.get("/pipelines").json()["items"] == [{"project": PROJECT, "dag": DAG}]
    assert client.get(RUN).json()["id"] == "manual__x"
    assert client.get(BASE).json() == {"dags": [DAG], "can_run": True}
    history = client.get(RUNS)
    assert len(history.json()["runs"]) == 1
    assert "hidden" not in history.text
    assert client.get(RUN + "/tasks").json()["tasks"][0]["state"] == "pending"
    log = client.get(LOG)
    assert "PROJECT_WRITE_OK" in log.text and "hidden" not in log.text
    assert sum(c.url.path == "/auth/token" for c in calls) == 1


def test_access_and_recreation(portal):
    client, user, calls, replies, meta, path = portal
    user.projects = []
    assert client.get("/pipelines").json()["items"] == []
    assert client.get(BASE).status_code == 403
    user.projects = [PROJECT]
    user.roles[PROJECT] = "viewer"
    assert client.get(BASE).json()["can_run"] is False
    assert client.post(RUNS, headers=HEADERS, json={"request_id": str(uuid4())}).status_code == 403
    assert client.get(LOG).status_code == 403
    assert client.get(BASE + "/platform-smoke/runs").status_code == 404
    assert not calls
    assert client.get(RUN + "/tasks").status_code == 200
    user.admin = True
    replies["manual__x"] = dict(ROW, queued_at="2024-02-03T00:00:00Z")
    assert client.get(LOG).status_code == 404
    meta.uid = "new"
    assert client.get(RUNS).status_code == 409
    path.unlink()
    assert client.get(BASE).json()["dags"] == []


def test_trigger_and_upstream_errors(portal):
    client, _, calls, replies, *_ = portal
    body = {"request_id": str(uuid4())}
    assert client.post(RUNS, json=body).status_code == 403
    assert client.post(RUNS, json=dict(body, conf={}), headers=HEADERS).status_code == 422
    assert client.post(RUNS, json=body, headers=HEADERS).status_code == 200
    assert json.loads(calls[-1].content) == {
        "dag_run_id": "portal__" + body["request_id"],
        "logical_date": None,
    }
    replies[DAG]["is_paused"] = True
    assert client.post(RUNS, json=body, headers=HEADERS).status_code == 409
    assert client.get(LOG.replace("write", "..")).status_code == 404


@pytest.mark.parametrize(
    ("endpoint", "status", "expected", "detail"),
    [
        ("dagRuns", 403, 424, "permissions"),
        ("dagRuns", 404, 424, "import errors"),
        (DAG, 403, 424, "permissions"),
        (DAG, 404, 424, "import errors"),
        ("token", 403, 503, "unavailable"),
        ("dagRuns", 500, 503, "unavailable"),
    ],
)
def test_history_dependency_errors(portal, endpoint, status, expected, detail):
    client, _, _, replies, *_ = portal
    replies[endpoint] = status
    response = client.get(RUNS)
    assert response.status_code == expected
    assert detail in response.json()["detail"] and "hidden" not in response.text


def test_projected_catalog_overrides_bootstrap_without_rotating_credentials(portal):
    client, _, calls, _, _, path = portal
    credentials = path.read_bytes()
    catalog = path.with_suffix(".json")
    for dags in [[PROJECT + "-etl"], []]:
        catalog.write_text(json.dumps({"uid": "live", "dags": dags}))
        assert client.get(BASE).json()["dags"] == dags
        assert client.get(RUNS).status_code == 404
    catalog.write_text(json.dumps({"uid": "old", "dags": [DAG]}))
    assert client.get(BASE).status_code == 409
    catalog.write_text(json.dumps({"uid": "live", "dags": ["project-other-etl"]}))
    assert client.get(BASE).status_code == 503
    assert not calls and path.read_bytes() == credentials


def test_application_catalog_and_integration_boundaries(portal):
    client, user, calls, *_ = portal
    check = f"/projects/{PROJECT}/integrations/airflow/check"
    scope = "/integrations?project=" + PROJECT
    apps = client.get("/applications")
    (item,) = apps.json()["items"]
    assert item["path"] == "/pipelines" and item["url"] is None and "password" not in apps.text
    assert client.get("/integrations").status_code == 403
    assert client.get(check).status_code == 403
    assert client.get(scope).status_code == 403
    user.roles[PROJECT] = "owner"
    assert item["capabilities"] == ["launch"]
    assert client.get(scope).json()["items"] == [{**item, "capabilities": ["launch", "check"]}]
    assert client.get(check).json() == dict(dag=DAG, paused=False)
    assert all(req.method == "GET" or req.url.path == "/auth/token" for req in calls)
    user.projects = []
    assert client.get("/applications").json() == {"items": []}
    user.admin = True
    apps = client.get("/applications").json()["items"]
    assert [app["id"] for app in apps] == ["airflow", "mlflow"]
    assert apps[0]["url"] == "https://airflow.dev.example.test"
    listing = client.get("/integrations")
    assert listing.status_code == 200 and "token=x" not in listing.text


def test_bounded_summary(portal):
    client, user, calls, *_ = portal
    path = "/pipelines/summary"
    key = PROJECT + ":" + DAG
    result = client.get(path, params={"item": [key, PROJECT + ":missing"]})
    runs, missing = result.json()["items"]
    assert runs["runs"][0]["state"] == "success" and missing is None
    assert len([c for c in calls if c.url.path.endswith("/dagRuns")]) == 1
    assert client.get(path, params={"item": [key] * 9}).status_code == 422
    user.projects = []
    assert client.get(path, params={"item": key}).status_code == 403


def test_separate_production_credentials_and_permissions(portal):
    client, user, _, _, meta, path = portal
    prod = BASE + "-prod"
    assert client.get(prod).json() == {"dags": [], "can_run": False}
    config = json.loads(path.read_text())
    config.update(url="https://airflow.example.test", uid="prod", dags=[])
    path.with_name(PROJECT + ".prod").write_text(json.dumps(config))
    path.with_name(PROJECT + ".prod.json").write_text(json.dumps({"uid": "prod", "dags": [DAG]}))
    assert client.get(prod).status_code == 409
    meta.uid = "prod"
    assert client.get(prod).json() == {"dags": [DAG], "can_run": False}
    assert (
        client.post(
            prod + "/" + DAG + "/runs", headers=HEADERS, json={"request_id": str(uuid4())}
        ).status_code
        == 403
    )
    assert client.get(LOG.replace(BASE, prod)).status_code == 403
    assert client.get(f"/projects/{PROJECT}/pipeline-releases/{DAG}/promote").status_code == 403
    user.roles[PROJECT] = "owner"
    assert client.get(prod).json()["can_run"]


def test_both_environment_directory_snapshots_graph_and_connection_checks(portal):
    client, user, calls, replies, meta, path = portal
    cfg = json.loads(path.read_text())
    cfg.update(url="https://airflow.example.test")
    path.with_name(PROJECT + ".prod").write_text(json.dumps(cfg))
    rows = client.get("/pipelines?env=all").json()["items"]
    assert [r["environment"] for r in rows] == ["dev", "prod"]
    query = "/pipelines/summary?item=" + PROJECT + ":" + DAG
    assert client.get(query).json()["items"][0]["runs"][0]["state"] == "success"
    replies["dagRuns"] = {"dag_runs": [dict(ROW, state="failed")]}
    assert client.get(query + "&env=prod").json()["items"][0]["runs"][0]["state"] == "failed"
    assert client.get(query).json()["items"][0]["runs"][0]["state"] == "success"
    assert len([r for r in calls if r.url.path.endswith("/dagRuns")]) == 2
    user.roles[PROJECT] = "owner"
    check = f"/projects/{PROJECT}/integrations/airflow/check?env=prod"
    assert client.get(check).status_code == 200
    assert calls[-1].url.host == "airflow.example.test"
    item = client.get("/applications").json()["items"][0]
    assert not item["launch_urls"] and len(item["connections"]) == 2
    user.admin = True
    assert set(client.get("/applications").json()["items"][0]["launch_urls"]) == {"dev", "prod"}
    replies["tasks"] = {"tasks": [dict(task_id="load", downstream_task_ids=["check"], params="secret")]}
    graph = client.get(BASE + "-prod/" + DAG + "/graph")
    assert graph.json() == {"nodes": [{"id": "load", "next": ["check"]}]}
    assert calls[-1].url.host == "airflow.example.test"


def test_health_only_uses_authorized_catalog_bindings(portal, monkeypatch):
    from app.services import pipeline_monitor

    client, user, calls, replies, meta, path = portal
    seen = []

    async def snapshots(db, keys):
        seen.extend(keys)
        return {(p, e, dag): {"checked": None, "stale": None, "snapshot": None} for p, e, uid, dag in keys}

    monkeypatch.setattr(pipeline_monitor, "snapshots", snapshots)
    data = client.get("/pipelines?env=all&health=true").json()
    assert data["items"][0]["health"]["checked"] is None
    assert client.get(BASE + "?health=true").json()["connected"]
    assert seen == [(PROJECT, "dev", "live", DAG)] * 2
    seen.clear()
    meta.uid = "recreated"
    data = client.get("/pipelines?env=all&health=true").json()
    assert not data["items"] and data["bindings"][0]["status"] == "Unavailable"
    user.projects = []
    assert not client.get("/pipelines?health=true").json()["projects"]
    assert not calls and not seen
    meta.uid = "live"
    user.projects = [PROJECT]
    replies[DAG].update(timetable_summary="@daily", next_dagrun_run_after=ROW["run_after"])
    assert client.get(RUNS).json()["next_run"] == ROW["run_after"]
    replies[DAG]["is_paused"] = True
    assert client.get(RUNS).json()["next_run"] is None


def test_directory_route_preserves_status_filter_and_focused_dag(portal, monkeypatch):
    from app.api import pipelines

    client, _, _, _, _, path = portal
    other = PROJECT + "-zz"
    path.write_text(json.dumps({**json.loads(path.read_text()), "dags": [DAG, other]}))
    cached = AsyncMock(return_value={"items": []})
    monkeypatch.setattr(pipelines, "page_of", cached)
    base = "/pipelines?health=true&env=all&view=list"
    assert client.get(base + "&status=Failed&source=" + PROJECT + "&dag=" + DAG).status_code == 200
    args = cached.await_args.args
    assert args[1] == [(PROJECT, "dev", "live", dag) for dag in (DAG, other)]
    assert args[2:] == ("", "Failed", "", 1, False, (PROJECT, DAG))
    assert client.get("/pipelines?health=true&view=overview").status_code == 200
    assert cached.await_args.args[-2:] == (True, None)


def test_pause_and_resume_review_and_scope(portal, monkeypatch):
    from app.services import pipeline_monitor

    client, user, calls, replies, *_ = portal
    monkeypatch.setattr(pipeline_monitor, "reserve", AsyncMock(return_value=uuid4()))
    monkeypatch.setattr(pipeline_monitor, "record", AsyncMock())
    base = f"/projects/{PROJECT}/pipeline-controls/"
    assert client.get(base + f"prod/{DAG}/pause").status_code == 403
    assert client.get(base + "dev/other/pause").status_code == 404
    for action in ("pause", "resume"):
        path = base + f"dev/{DAG}/" + action
        review = client.get(path).json()
        body = {k: review[k] for k in ("head", "uid", "target")}
        body["confirmation"] = DAG
        assert client.post(path, json=body).status_code == 403
        assert client.post(path, json=dict(body, uid="old"), headers=HEADERS).status_code == 409
        assert client.post(path, json=body, headers=HEADERS).status_code == 200
        assert client.post(path, json=body, headers=HEADERS).status_code == 409
        assert replies[DAG]["is_paused"] == (action == "pause")
    assert len([r for r in calls if r.method == "PATCH"]) == 2


def test_connection_health_is_scoped_and_reuses_cached_sample(portal, monkeypatch):
    from app.services import pipeline_monitor

    client, user, calls, *_ = portal
    user.admin = True
    read = AsyncMock(
        return_value={
            (PROJECT, "dev", DAG): dict(
                checked="now", snapshot=None, previous={"at": "before"}, stale=False
            )
        }
    )
    monkeypatch.setattr(pipeline_monitor, "snapshots", read)
    result = client.get("/integrations?health=true")
    row = result.json()["items"][0]["connections"][0]
    assert row["probe"] == "Check failed" and row["last_success"] == "before"
    assert read.await_args.args[1] == [(PROJECT, "dev", "live", DAG)]
    assert not calls


@pytest.mark.parametrize(
    ("env", "url"),
    [
        ("dev", "https://airflow.example.test"),
        ("prod", "https://airflow.dev.example.test"),
        ("dev", "https://airflow.dev.example.test.invalid"),
    ],
)
def test_reject_wrong_airflow_origin_before_sending_credentials(portal, env, url):
    client, _, calls, _, _, path = portal
    config = dict(json.loads(path.read_text()), url=url)
    target = path if env == "dev" else path.with_name(PROJECT + ".prod")
    target.write_text(json.dumps(config))
    assert client.get(BASE if env == "dev" else BASE + "-prod").status_code == 503
    assert not calls


@pytest.mark.parametrize("zone", ["example.test", "portal.example.test"])
def test_root_portal_airflow_endpoint(portal, zone):
    _, _, _, _, _, path = portal
    settings = SimpleNamespace(
        pipelines_dir=path.parent,
        kubernetes_mode="in-cluster",
        kubeconfig=None,
        origin=httpx.URL(f"https://{zone}"),
        apps_domain=f"apps.{zone}",
    )
    expected = f"https://airflow.dev.{zone}"
    path.write_text(json.dumps(dict(json.loads(path.read_text()), url=expected)))
    assert airflow.connection(settings, PROJECT)[0]["url"] == expected


def test_airflow_launches_without_projects_are_admin_only():
    from app.services.applications import catalog

    urls = {
        "airflow-dev": "https://airflow.dev.example.test",
        "airflow-prod": "https://airflow.example.test",
    }
    settings = SimpleNamespace(
        service_urls=urls, argocd_url=None, grafana_namespace_dashboard=None, kubernetes_mode="in-cluster"
    )
    ctx = SimpleNamespace(settings=settings, definitions=lambda: {})
    assert catalog(ctx, SimpleNamespace(admin=False))["items"] == []
    for manage in (True, False):
        (app,) = catalog(ctx, SimpleNamespace(admin=True), manage=manage)["items"]
        assert app["launch_urls"] == {"dev": urls["airflow-dev"], "prod": urls["airflow-prod"]}
        assert app["status"] == "Configured" and not app["connections"]


def test_latest_failure_independent_of_history_page():
    client = airflow.Pipeline(None, DAG)
    failure = dict(ROW, state="failed", dag_run_id="latest")
    client.request = Mock(
        side_effect=[
            {"dag_runs": [dict(failure, dag_run_id="old")]},
            {"dag_runs": [failure]},
            {"is_paused": False},
        ]
    )
    result = client.history(datetime(2026, 1, 1, tzinfo=UTC), 15)
    assert result["latest_failed"]["id"] == "latest"
    assert result["runs"][0]["id"] == "old"
    assert client.request.call_args_list[1].kwargs["params"]["state"] == "failed"
    assert "conf" not in result["latest_failed"]
