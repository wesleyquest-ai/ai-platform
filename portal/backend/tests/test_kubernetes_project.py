from contextlib import asynccontextmanager
from unittest.mock import Mock

import pytest
from httpx import ASGITransport, AsyncClient
from kubernetes import client
from kubernetes.client.exceptions import ApiException

from app.integrations import kubernetes
from app.main import Settings, create_app

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend():
    return "asyncio"


@asynccontextmanager
async def live_client(**settings_overrides):
    settings_overrides.setdefault("kubernetes_namespaces", {"project-a", "project-b"})
    settings = Settings(
        _env_file=None, kubernetes_mode="kubeconfig", kubeconfig="/reader", **settings_overrides
    )
    async with AsyncClient(
        transport=ASGITransport(app=create_app(settings)), base_url="http://test"
    ) as api:
        yield api


@pytest.mark.parametrize("namespace", ["project-a", "project-b"])
async def test_live_project_detail_uses_its_namespace(monkeypatch, namespace):
    api = Mock()
    pod = client.V1Pod(
        metadata=client.V1ObjectMeta(name="worker"),
        spec=client.V1PodSpec(containers=[client.V1Container(name="worker")]),
        status=client.V1PodStatus(
            phase="Pending",
            conditions=[client.V1PodCondition(type="PodScheduled", status="False", reason="Unschedulable")],
        ),
    )
    api.list_namespaced_pod.side_effect = [
        client.V1PodList(metadata=client.V1ListMeta(_continue="next"), items=[]),
        client.V1PodList(metadata=client.V1ListMeta(), items=[pod]),
    ]
    quota = client.V1ResourceQuota(
        metadata=client.V1ObjectMeta(name="project-capacity"),
        spec=client.V1ResourceQuotaSpec(hard={"requests.cpu": "1", "requests.memory": "1Gi"}),
        status=client.V1ResourceQuotaStatus(
            hard={"requests.cpu": "1", "requests.memory": "1Gi"}, used={"requests.cpu": "0"}
        ),
    )
    api.list_namespaced_resource_quota.return_value = client.V1ResourceQuotaList(
        metadata=client.V1ListMeta(), items=[quota]
    )
    load_config = Mock()
    monkeypatch.setattr(kubernetes.config, "load_kube_config", load_config)
    monkeypatch.setattr(kubernetes.client, "CoreV1Api", lambda _: api)

    async with live_client() as portal:
        response = await portal.get(f"/api/v1/projects/{namespace}")
        assert response.status_code == 200
        assert response.json() == {
            "demo": False,
            "id": namespace,
            "namespace": namespace,
            "status": "Needs attention",
            "pods": [
                {
                    "name": "worker",
                    "restarts": 0,
                    "created_at": None,
                    "phase": "Pending",
                    "ready": 0,
                    "total": 1,
                    "is_ready": False,
                    "reason": "Unschedulable",
                    "node_name": None,
                    "node_asset_id": None,
                }
            ],
            "quotas": [
                {
                    "name": "project-capacity",
                    "entries": [
                        {"resource": "requests.cpu", "used": "0", "hard": "1"},
                        {"resource": "requests.memory", "used": None, "hard": "1Gi"},
                    ],
                }
            ],
        }
        assert (await portal.get("/api/v1/projects/default")).status_code == 404

    requests = api.list_namespaced_pod.call_args_list
    assert [(call.kwargs["namespace"], call.kwargs["_continue"]) for call in requests] == [
        (namespace, None),
        (namespace, "next"),
    ]
    assert api.list_namespaced_resource_quota.call_args.kwargs["namespace"] == namespace
    assert load_config.call_args.kwargs["config_file"] == "/reader"
    assert load_config.call_args.kwargs["persist_config"] is False


async def test_live_detail_respects_configured_namespaces(monkeypatch):
    read_project = Mock()
    monkeypatch.setattr(kubernetes, "read_project", read_project)
    async with live_client(kubernetes_namespaces={"project-a"}) as portal:
        assert (await portal.get("/api/v1/projects/project-b")).json()["demo"] is True
        assert (await portal.get("/api/v1/projects/default")).status_code == 404
    read_project.assert_not_called()


async def test_live_permission_failure_does_not_fall_back_to_demo(monkeypatch):
    read_project = Mock(side_effect=ApiException(status=403))
    monkeypatch.setattr(kubernetes, "read_project", read_project)
    async with live_client() as portal:
        response = await portal.get("/api/v1/projects/project-a")
    assert response.status_code == 503
    assert response.json()["detail"] == "The portal lacks Kubernetes read access for this project."


async def test_live_projects_report_empty_and_unavailable_separately(monkeypatch):
    api = Mock()
    api.list_namespaced_pod.side_effect = [
        client.V1PodList(metadata=client.V1ListMeta(), items=[]),
        ApiException(status=403),
    ]
    monkeypatch.setattr(kubernetes.config, "load_kube_config", Mock())
    monkeypatch.setattr(kubernetes.client, "CoreV1Api", lambda _: api)

    async with live_client() as portal:
        response = await portal.get("/api/v1/projects")
    assert response.status_code == 200
    assert response.json() == {
        "demo": False,
        "items": [
            {
                "id": "project-a",
                "name": "project-a",
                "namespace": "project-a",
                "status": "No workloads",
                "pod_count": 0,
            },
            {
                "id": "project-b",
                "name": "project-b",
                "namespace": "project-b",
                "status": "Unavailable",
                "pod_count": None,
            },
        ],
    }
    assert [call.kwargs["namespace"] for call in api.list_namespaced_pod.call_args_list] == [
        "project-a",
        "project-b",
    ]
    api.list_namespaced_resource_quota.assert_not_called()


@pytest.mark.parametrize(
    ("phase", "ready", "expected"),
    [
        ("Running", "True", "Healthy"),
        ("Running", "False", "Needs attention"),
        ("Pending", "False", "Needs attention"),
        ("Failed", "False", "Needs attention"),
        ("Succeeded", "False", "Completed"),
    ],
)
async def test_project_list_and_detail_share_pod_status(monkeypatch, phase, ready, expected):
    api = Mock()
    pod = client.V1Pod(
        metadata=client.V1ObjectMeta(name="worker"),
        spec=client.V1PodSpec(node_name="node-b", containers=[client.V1Container(name="worker")]),
        status=client.V1PodStatus(
            phase=phase, conditions=[client.V1PodCondition(type="Ready", status=ready)]
        ),
    )
    api.list_node.return_value = client.V1NodeList(
        metadata=client.V1ListMeta(),
        items=[
            client.V1Node(
                metadata=client.V1ObjectMeta(name="node-b", labels={kubernetes.ASSET_ID: "asset-b"})
            )
        ],
    )
    api.list_namespaced_pod.return_value = client.V1PodList(metadata=client.V1ListMeta(), items=[pod])
    api.list_namespaced_resource_quota.return_value = client.V1ResourceQuotaList(
        metadata=client.V1ListMeta(), items=[]
    )
    monkeypatch.setattr(kubernetes.config, "load_kube_config", Mock())
    monkeypatch.setattr(kubernetes.client, "CoreV1Api", lambda _: api)
    async with live_client(kubernetes_namespaces={"project-a"}) as portal:
        listing = (await portal.get("/api/v1/projects")).json()
        detail = (await portal.get("/api/v1/projects/project-a")).json()
    assert len(listing["items"]) == 1
    assert listing["items"][0]["pod_count"] == 1
    assert detail["pods"][0]["node_name"] == "node-b"
    assert detail["pods"][0]["node_asset_id"] == "asset-b"
    assert listing["items"][0]["status"] == detail["status"] == expected


async def test_development_inventory_scoped_to_project(monkeypatch):
    api = Mock()
    monkeypatch.setattr(kubernetes.config, "load_kube_config", Mock())
    for name in ("CoreV1Api", "AppsV1Api", "BatchV1Api"):
        monkeypatch.setattr(kubernetes.client, name, lambda _: api)
    reads = [
        "deployment",
        "stateful_set",
        "daemon_set",
        "job",
        "cron_job",
        "persistent_volume_claim",
        "pod",
        "event",
    ]
    for name in reads:
        page = getattr(api, "list_namespaced_" + name).return_value
        page.items = []
        page.metadata._continue = None
    async with live_client() as portal:
        for section in ("workloads", "storage", "events"):
            response = await portal.get(f"/api/v1/projects/project-a/inventory/{section}")
            assert response.json() == []
        assert (await portal.get("/api/v1/projects/project-a/history?window=90d")).status_code == 422
        assert (await portal.get("/api/v1/projects/project-a/history")).status_code == 503
        assert (await portal.get("/api/v1/projects/default/inventory/events")).status_code == 404
    for name in reads:
        assert getattr(api, "list_namespaced_" + name).call_args.kwargs["namespace"] == "project-a"


def test_quota_reconciliation(monkeypatch):
    from contextlib import nullcontext

    api = Mock()
    monkeypatch.setattr(kubernetes, "_core_api", lambda *_: nullcontext(api))
    page = api.list_namespaced_resource_quota.return_value
    page.items = []
    page.metadata._continue = None

    def check(target):
        return kubernetes.quota_status("project-a", "in-cluster", None, target)

    expected = {"limits.memory": "1Gi", "pods": "10"}
    assert check(expected) == "Provisioning"
    observed = {"limits.memory": "1024Mi", "pods": "5"}
    page.items = [
        client.V1ResourceQuota(
            metadata=client.V1ObjectMeta(name="project-capacity"),
            status=client.V1ResourceQuotaStatus(hard=observed),
        )
    ]
    assert check(expected) == "Updating"
    page.items[0].status.hard["pods"] = "10"
    assert check(expected) == "Active"


async def test_nodes_are_paginated_and_capacity_survives_prometheus_failure(monkeypatch):
    from unittest.mock import AsyncMock

    import httpx

    from app.integrations import infrastructure

    api = Mock()

    def page(name, ready, cordoned, token):
        return client.V1NodeList(
            metadata=client.V1ListMeta(_continue=token),
            items=[
                client.V1Node(
                    metadata=client.V1ObjectMeta(
                        name=name,
                        labels={kubernetes.ASSET_ID: "asset-one", "kubernetes.io/hostname": "host-one"}
                        if name == "one"
                        else {},
                    ),
                    spec=client.V1NodeSpec(unschedulable=cordoned),
                    status=client.V1NodeStatus(
                        conditions=[client.V1NodeCondition(type="Ready", status=ready)],
                        capacity={"cpu": "4", "memory": "8Gi"},
                        allocatable={"cpu": "3750m", "memory": "7340032Ki"},
                    ),
                )
            ],
        )

    api.list_node.side_effect = [page("one", "True", False, "next"), page("two", "Unknown", True, None)]
    monkeypatch.setattr(kubernetes.config, "load_kube_config", Mock())
    monkeypatch.setattr(kubernetes.client, "CoreV1Api", Mock(return_value=api))
    monkeypatch.setattr(
        infrastructure, "read_snapshot", AsyncMock(side_effect=httpx.ReadTimeout("offline"))
    )
    async with live_client(infrastructure_enabled=True, prometheus_url="http://prometheus.test") as portal:
        result = await portal.get("/api/v1/infrastructure")
        assert result.status_code == 200
        data = result.json()
        assert data["metrics_available"] is False
        assert data["usage"]["cpu_cores"] is None
        assert data["allocatable"] == {"cpu_cores": 7.5, "memory_bytes": 14 * 2**30}
        assert data["capacity"]["cpu_cores"] == 8
        assert [(n["ready"], n["cordoned"]) for n in data["nodes"]] == [(True, False), (False, True)]
        assert [(n["name"], n["asset_id"], n["hostname"]) for n in data["nodes"]] == [
            ("one", "asset-one", "host-one"),
            ("two", None, None),
        ]
        assert api.list_node.call_args.kwargs["_continue"] == "next"
        assert "namespace" not in api.list_node.call_args.kwargs
        api.list_node.side_effect = ApiException(status=403)
        assert (await portal.get("/api/v1/infrastructure")).status_code == 503


async def test_catalog_routes_project_ids_to_development(monkeypatch, tmp_path):
    import json

    from test_auth import catalog_project

    path = tmp_path / "projects.json"
    path.write_text(json.dumps({"project-example": catalog_project("project-example")}))
    api = Mock()
    api.list_namespaced_pod.return_value = client.V1PodList(metadata=client.V1ListMeta(), items=[])
    api.list_namespaced_resource_quota.return_value = client.V1ResourceQuotaList(
        metadata=client.V1ListMeta(), items=[]
    )
    monkeypatch.setattr(kubernetes.config, "load_kube_config", Mock())
    monkeypatch.setattr(kubernetes.client, "CoreV1Api", lambda _: api)
    async with live_client(projects_file=path) as portal:
        listing = (await portal.get("/api/v1/projects")).json()["items"]
        detail = (await portal.get("/api/v1/projects/project-example")).json()
        for item in (listing[0], detail):
            assert item["id"] == "project-example"
            assert item["namespace"] == "project-example-dev"
        assert (await portal.get("/api/v1/projects/project-example-dev")).status_code == 404
        assert all(
            c.kwargs["namespace"] == "project-example-dev" for c in api.list_namespaced_pod.call_args_list
        )
        path.write_text("{}")
        assert (await portal.get("/api/v1/projects")).json()["items"] == []


def test_storage_consumer_states():
    api = Mock()
    page = api.list_namespaced_pod.return_value
    page.metadata._continue = None
    page.items = []
    for phase in ("Running", "Pending", "Succeeded", "Failed"):
        pod = Mock()
        pod.status.phase = phase
        pod.metadata.name = phase.lower()
        volume = Mock()
        volume.persistent_volume_claim.claim_name = "shared-storage"
        pod.spec.volumes = [volume, volume]
        page.items.append(pod)
    assert kubernetes.claim_consumers(api, "example") == {"shared-storage": {"running", "pending"}}
    api.list_namespaced_pod.side_effect = kubernetes.ApiException(status=403)
    assert kubernetes.claim_consumers(api, "example") is None
