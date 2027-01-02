from contextlib import nullcontext
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from app.api import projects
from app.api.dependencies import Context
from app.core.auth import Principal
from app.integrations import deployments, drain


def application():
    return {
        "metadata": {
            "name": "project-a-api-dev",
            "labels": {
                "app.kubernetes.io/name": "api",
                deployments.PREFIX + "project": "project-a",
                deployments.PREFIX + "environment": "dev",
            },
        },
        "spec": {
            "project": "project-a-dev-apps",
            "destination": {"namespace": "project-a-dev", "server": "https://kubernetes.default.svc"},
            "source": {
                "repoURL": "https://example.org/repo.git",
                "path": "apps/project-a/api/overlays/development",
            },
        },
        "status": {
            "sync": {"status": "OutOfSync"},
            "health": {"status": "Healthy"},
            "history": [{"revision": str(i), "source": {"secret": "hidden"}} for i in range(12)],
        },
    }


def test_scope_and_history():
    app = application()
    allowed = {"project-a"}
    row = deployments.service(app, allowed, "https://example.org/repo")
    assert row["sync"] == "OutOfSync" and row["health"] == "Healthy"
    assert len(row["history"]) == 10 and row["history"][0]["revision"] == "11"
    assert "hidden" not in str(row)
    compact = deployments.service(app, allowed, None, summary=True)
    assert compact["sync"] == "OutOfSync"
    assert not {"images", "resources", "history", "conditions"} & compact.keys()
    assert not deployments.service(app, {"project-b"}, None)
    assert not deployments.service(app, allowed, "https://example.org/other")
    for path, value in [
        (("metadata", "labels", deployments.PREFIX + "environment"), "prod"),
        (("spec", "destination", "namespace"), "project-b-dev"),
        (("spec", "destination", "server"), "remote"),
        (("spec", "project"), "project-a-dev-policies"),
        (("spec", "source", "path"), "projects/project-a/policies"),
        (("metadata", "name"), "project-b-api-dev"),
    ]:
        obj = app = application()
        for key in path[:-1]:
            obj = obj[key]
        obj[path[-1]] = value
        assert not deployments.service(app, allowed, None)


def test_paging_and_counts(monkeypatch):
    argo = Mock()
    argo.list_namespaced_custom_object.side_effect = [
        {"metadata": {"continue": "next"}, "items": []},
        {"metadata": {}, "items": [application()]},
    ]
    monkeypatch.setattr(deployments.client, "CustomObjectsApi", lambda _: argo)
    monkeypatch.setattr(deployments, "_core_api", lambda *_: nullcontext(Mock()))
    dep = Mock()
    dep.metadata.name = "api"
    dep.metadata.labels = {"app.kubernetes.io/name": "api"}
    dep.status.ready_replicas = 2
    dep.spec.replicas = 3
    image = "example.org/api@sha256:" + "a" * 64
    dep.spec.template.spec.containers = [
        SimpleNamespace(image=value) for value in (image, "example.org/sidecar:v1", image)
    ]
    monkeypatch.setattr(deployments, "_pages", lambda _, ns: [dep] if ns == "project-a-dev" else [])
    settings = SimpleNamespace(gitops_web_url=None, kubernetes_mode="in-cluster", kubeconfig=None)
    (row,) = deployments.read(settings, {"project-a"})
    assert row["images"] == [image, "example.org/sidecar:v1"]
    assert (row["ready"], row["desired"]) == (2, 3)
    assert argo.list_namespaced_custom_object.call_args.kwargs["_continue"] == "next"
    with pytest.raises(HTTPException):
        drain.require_no_services(Mock(), "project-a")
    argo.get_namespaced_custom_object.side_effect = drain.ApiException(status=404)
    drain.require_no_services(Mock(), "project-b")
    argo.get_namespaced_custom_object.side_effect = drain.ApiException(status=403)
    with pytest.raises(drain.ApiException):
        drain.require_no_services(Mock(), "project-b")


def test_project_filter(monkeypatch):
    user = Principal(id="u", name="U", admin=False, projects=["project-a"])
    settings = SimpleNamespace(kubernetes_mode="in-cluster", projects_file="catalog")
    ctx = Context(settings, SimpleNamespace(require_user=lambda: user))
    monkeypatch.setattr(ctx, "project_ids", lambda: {"project-a", "project-b"})
    reader = Mock(return_value=[])
    monkeypatch.setattr(deployments, "read", reader)
    api = FastAPI()
    api.include_router(projects.router(ctx))
    with TestClient(api) as http:
        assert http.get("/deployments?project=project-b").status_code == 403
        assert http.get("/deployments?project=project-b&application=other").status_code == 403
        assert http.get("/deployments?application=other").status_code == 400
        reader.assert_not_called()
        assert http.get("/deployments?project=project-a&application=api").json() == []
        reader.assert_called_once_with(settings, {"project-a"}, "api")
        reader.reset_mock()
        assert http.get("/deployments").json() == []
        reader.assert_called_once_with(settings, {"project-a"})
        reader.return_value = [
            dict(
                project="project-a",
                service="api",
                sync="Synced",
                health="Healthy",
                ready=1,
                desired=2,
                images=["private"],
                history=[{}],
            )
        ]
        (summary,) = http.get("/deployments?summary=true").json()
        assert summary["service"] == "api"
        assert "images" not in summary and "history" not in summary
        assert summary["state"] == "attention"
        reader.assert_called_with(settings, {"project-a"}, summary=True)
        assert http.get("/deployments?summary=true&project=project-b").status_code == 403
        user.admin = True
        assert http.get("/deployments").status_code == 200
        reader.assert_called_with(settings, {"project-a", "project-b"})
        reader.side_effect = OSError()
        assert http.get("/deployments").status_code == 503


def test_production_service_requires_matching_destination():
    app = application()
    app["metadata"]["name"] = "project-a-api-prod"
    app["metadata"]["labels"][deployments.PREFIX + "environment"] = "prod"
    spec = app["spec"]
    spec["project"] = "project-a-prod-apps"
    spec["source"]["path"] = "apps/project-a/api/overlays/production"
    assert deployments.service(app, {"project-a"}, None) is None
    spec["destination"]["namespace"] = "project-a-prod"
    assert deployments.service(app, {"project-a"}, None)["environment"] == "prod"
    assert deployments.service(app, {"project-b"}, None) is None


def test_production_read_and_admin_boundaries(monkeypatch):
    from app import catalog
    from app.api import administration

    principal = Principal(id="u", name="User", admin=False, projects=["project-a"])
    ctx = Context(
        SimpleNamespace(kubernetes_mode="in-cluster", projects_file="catalog", kubeconfig=None),
        SimpleNamespace(require_user=lambda: principal),
    )
    dev = dict(
        cpuRequestMillis=1000, cpuLimitMillis=1000, memoryRequestMiB=2048, memoryLimitMiB=2048, pods=5
    )
    target = catalog.Definition(id="project-a", name="Lab", development=dev)
    monkeypatch.setattr(ctx, "definitions", lambda: {"project-a": target})
    reader = Mock(return_value=SimpleNamespace(quotas=[], pods=[], status="No workloads"))
    monkeypatch.setattr(projects.kubernetes, "read_project", reader)
    monkeypatch.setattr(projects.kubernetes, "quota_status", Mock(return_value="Active"))
    api = FastAPI()
    api.include_router(projects.router(ctx))
    api.include_router(administration.router(ctx))
    with TestClient(api) as http:
        assert http.get("/projects/project-b/production").status_code == 403
        assert http.get("/projects/project-a/production").json() == {"configured": False}
        inventory = Mock(return_value=[])
        monkeypatch.setattr(projects.kubernetes, "read_inventory", inventory)
        path = "/projects/project-a/inventory/workloads?environment=prod"
        assert http.get(path).status_code == 404
        assert http.get(path.replace("project-a", "project-b")).status_code == 403
        inventory.assert_not_called()
        reader.assert_not_called()
        target.production = catalog.Production(**dev, storageQuota={"requestsGi": 30, "claims": 10})
        assert http.get("/projects/project-a/production").json()["state"] == "Active"
        from app.core.schemas import KubernetesProject, KubernetesProjects

        def listing(namespaces, *_):
            return KubernetesProjects(
                items=[
                    KubernetesProject(
                        id=ns,
                        namespace=ns,
                        name=ns,
                        pod_count=1,
                        status="Needs attention" if ns.endswith("-prod") else "Healthy",
                    )
                    for ns in namespaces
                ]
            )

        monkeypatch.setattr(projects.kubernetes, "read_projects", listing)
        item = http.get("/projects").json()["items"][0]
        assert item["development_status"] == "Healthy"
        assert item["production_status"] == item["status"] == "Needs attention"
        assert http.get(path).status_code == 200
        inventory.assert_called_once_with("project-a-prod", "in-cluster", None, "workloads")
        reader.assert_called_once_with("project-a-prod", "in-cluster", None)
        assert (
            http.post(
                "/admin/projects",
                json={"action": "update", "id": "project-a", "project": target.model_dump()},
            ).status_code
            == 403
        )
        principal.admin = True
        assert http.get("/admin/projects/project-a/delete-check").status_code == 409


def test_rollout_filters_events_by_controller_uid(monkeypatch):
    from app.integrations import kubernetes

    def resource(uid, kind, owner):
        ref = SimpleNamespace(controller=True, kind=kind, uid=owner)
        return SimpleNamespace(metadata=SimpleNamespace(name=uid, uid=uid, owner_references=[ref]))

    def event(uid):
        return SimpleNamespace(
            involved_object=SimpleNamespace(uid=uid, kind="Pod", name=uid),
            type="Warning",
            reason="Failed",
            series=None,
            last_timestamp=None,
            event_time=None,
            metadata=SimpleNamespace(creation_timestamp=None),
            message="Failed to pull image: 403 Forbidden hidden-secret",
        )

    dep = resource("api", "Deployment", "unused")
    dep.status = SimpleNamespace(
        updated_replicas=1,
        available_replicas=None,
        conditions=[SimpleNamespace(type="Progressing", status="False", reason="ProgressDeadlineExceeded")],
    )
    data = {
        "sets": [resource("set", "Deployment", "api"), resource("unrelated", "Deployment", "other")],
        "pods": [resource("pod", "ReplicaSet", "set"), resource("private", "ReplicaSet", "unrelated")],
        "events": [event("pod"), event("private"), event("deleted")],
    }
    api = SimpleNamespace(
        list_namespaced_replica_set="sets", list_namespaced_pod="pods", list_namespaced_event="events"
    )
    for module in (kubernetes, deployments):
        monkeypatch.setattr(module, "_pages", lambda name, ns: data[name])
    monkeypatch.setattr(deployments, "_pod", lambda pod: pod.metadata)
    result = deployments.rollout(api, api, "project-a-prod", dep)
    assert result["replicas"] == ["set"]
    assert [p.name for p in result["pods"]] == ["pod"]
    assert result["issues"] == ["ProgressDeadlineExceeded"]
    assert [e["hint"] for e in result["events"]] == ["Registry access denied"]
    assert "hidden-secret" not in str(result)


def test_internal_endpoint(monkeypatch):
    from app.integrations import workspaces as w

    ns = SimpleNamespace
    row = dict(service="demo", namespace="project-lab-dev", environment="dev")
    labels = {w.APP: "demo", w.SERVICE_ACCESS: "http"}
    pod = ns(metadata=ns(labels=labels), spec=ns(containers=[ns(ports=[ns(name="http", protocol="TCP")])]))
    dep = ns(spec=ns(template=pod))
    spec = ns(
        type="ClusterIP",
        cluster_ip="10.43.0.1",
        selector={w.APP: "demo"},
        ports=[ns(name="http", target_port="http", protocol="TCP", port=8081)],
    )
    svc = ns(metadata=ns(name="demo", deletion_timestamp=None), spec=spec)
    assert deployments.internal_endpoint(svc, dep, row) == dict(
        url="http://demo:8081", port=8081, workspace=True
    )
    prod = dict(row, environment="prod", namespace="project-lab-prod")
    assert deployments.internal_endpoint(svc, dep, prod) == dict(
        url="http://demo.project-lab-prod.svc:8081", port=8081, workspace=False
    )
    api = Mock()
    network = Mock()
    monkeypatch.setattr(deployments.client, "NetworkingV1Api", lambda _: network)
    monkeypatch.setattr(
        deployments, "_pages", lambda method, ns: [svc] if method == api.list_namespaced_service else []
    )
    settings = ns(workspace_enabled=True, workspace_egress=[])
    assert not deployments.access(api, settings, row, dep)["workspace"]
    settings.workspace_egress = [w.SERVICE_EGRESS]
    api.api_client.sanitize_for_serialization.return_value = []
    assert not deployments.access(api, settings, row, dep)["workspace"]
    labels.pop(w.SERVICE_ACCESS)
    assert not deployments.internal_endpoint(svc, dep, row)["workspace"]
    spec.selector = {w.APP: "other"}
    assert deployments.internal_endpoint(svc, dep, row) is None
    spec.selector = {w.APP: "demo"}
    spec.type = "ExternalName"
    assert deployments.internal_endpoint(svc, dep, row) is None


def test_old_ready_replicas_do_not_complete_a_rollout():
    from app.services.directories import state

    status = SimpleNamespace(
        observed_generation=1,
        conditions=[],
        updated_replicas=1,
        replicas=2,
        ready_replicas=1,
        available_replicas=1,
    )
    dep = SimpleNamespace(
        metadata=SimpleNamespace(generation=2), spec=SimpleNamespace(replicas=1), status=status
    )
    row = dict(health="Healthy", sync="Synced", desired=1, ready=1)
    assert deployments.rollout_stage(dep) == "observing"
    status.observed_generation = 2
    assert deployments.rollout_stage(dep) == "replacing"
    assert state({**row, "ready": 0, "stage": "starting"}) == "Progressing"
    assert state(dict(**row, stage=deployments.rollout_stage(dep))) == "Progressing"
    status.conditions = [SimpleNamespace(type="Progressing", status="False")]
    assert state(dict(**row, stage=deployments.rollout_stage(dep))) == "attention"
    status.conditions = []
    status.replicas = 1
    assert deployments.rollout_stage(dep) == "available"
    assert state(dict(**row, stage=deployments.rollout_stage(dep))) == "Healthy"


def test_compare_exposes_only_resource_requests_and_http_port():
    container = SimpleNamespace(
        resources=SimpleNamespace(requests={"cpu": "500m", "memory": "512Mi"}),
        ports=[SimpleNamespace(name="http", container_port=8000)],
        env=["private"],
    )
    assert deployments.pod_settings([container]) == {"cpu": "500m", "memory": "512Mi", "port": 8000}
    assert deployments.pod_settings([container, container]) is None
