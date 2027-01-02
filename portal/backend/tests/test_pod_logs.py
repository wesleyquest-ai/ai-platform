from contextlib import nullcontext
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from kubernetes import client
from kubernetes.client.exceptions import ApiException

from app.api import projects
from app.api.dependencies import Context
from app.core.auth import Principal
from app.integrations import kubernetes, workspaces

URL = "/projects/project-a/pods/example-1/logs"


@pytest.fixture
def logs(monkeypatch):
    user = Principal(
        id="me", name="Me", admin=False, projects=["project-a"], roles={"project-a": "developer"}
    )
    settings = SimpleNamespace(
        kubernetes_mode="in-cluster", projects_file="catalog", kubeconfig=None, workspace_enabled=True
    )
    ctx = Context(settings, SimpleNamespace(require_user=lambda: user, issuer="issuer"))
    monkeypatch.setattr(ctx, "definitions", lambda: {"project-a": SimpleNamespace(production=True)})
    core = Mock()
    pod = client.V1Pod(
        metadata=client.V1ObjectMeta(name="example-1", labels={}),
        spec=client.V1PodSpec(
            containers=[client.V1Container(name="app")], init_containers=[client.V1Container(name="init")]
        ),
    )
    core.list_namespaced_pod.return_value.items = [pod]
    core.read_namespaced_pod_log.return_value = 'ok\nAuthorization: Bearer private\n{"token":"private"}'
    monkeypatch.setattr(kubernetes, "_core_api", lambda *_: nullcontext(core))
    api = FastAPI()
    api.include_router(projects.router(ctx))
    with TestClient(api) as http:
        yield http, user, core, pod


def test_scoped_logs(logs):
    http, user, core, _ = logs
    assert http.get(URL + "?environment=prod").status_code == 403
    assert http.get(URL.replace("project-a", "project-b")).status_code == 403
    user.roles["project-a"] = "viewer"
    assert http.get(URL).status_code == 403
    core.list_namespaced_pod.assert_not_called()
    user.roles["project-a"] = "owner"
    response = http.get(URL + "?environment=prod&previous=true&container=init")
    assert response.status_code == 200
    assert "no-store" in response.headers["cache-control"]
    assert "private" not in response.json()["text"]
    assert response.json()["containers"] == ["app", "init"]
    call = core.read_namespaced_pod_log.call_args
    assert call.args == ("example-1", "project-a-prod")
    assert call.kwargs["previous"] and call.kwargs["limit_bytes"] == 65536
    assert call.kwargs["tail_lines"] == 300 and call.kwargs["container"] == "init"


def test_personal_logs(logs):
    http, user, core, pod = logs
    pod.metadata.labels = {workspaces.APP: workspaces.NAME, workspaces.OWNER: "another"}
    user.admin = True
    assert http.get(URL).status_code == 403
    core.read_namespaced_pod_log.assert_not_called()
    pod.metadata.labels[workspaces.OWNER] = workspaces.identity("issuer", "me")
    assert http.get(URL + "?container=other").status_code == 404
    core.read_namespaced_pod_log.side_effect = ApiException(status=400, reason="private")
    response = http.get(URL + "?previous=true")
    assert response.json()["notice"] and "private" not in response.text
    core.read_namespaced_pod_log.side_effect = ApiException(status=403, reason="private")
    response = http.get(URL)
    assert response.status_code == 503 and "private" not in response.text
