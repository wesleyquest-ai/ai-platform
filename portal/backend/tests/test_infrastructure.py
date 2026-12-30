from datetime import datetime
from unittest.mock import AsyncMock

import httpx
import pytest
from httpx import ASGITransport, AsyncClient

from app.integrations import infrastructure
from app.main import Settings, create_app

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend():
    return "asyncio"


async def test_disabled_infrastructure_does_not_query_prometheus(monkeypatch):
    read_snapshot = AsyncMock()
    monkeypatch.setattr(infrastructure, "read_snapshot", read_snapshot)
    app = create_app(Settings(_env_file=None, prometheus_url="http://prometheus.test"))
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        response = await client.get("/api/v1/infrastructure")

    assert response.json() == {"status": "disabled"}
    read_snapshot.assert_not_awaited()


async def test_infrastructure_groups_namespace_usage_and_preserves_missing_measurements(monkeypatch):
    requests = []

    def sample(labels, value):
        return {"metric": labels, "value": [1, str(value)]}

    capacity = [
        sample({"node": "node-a", "resource": "cpu"}, 8),
        sample({"node": "node-b", "resource": "cpu"}, 16),
        sample({"node": "node-b", "resource": "memory"}, 17179869184),
    ]
    results = {
        **{query: [] for query, _ in infrastructure.DETAIL_QUERIES.values()},
        infrastructure.LABEL_QUERY: [
            sample({"namespace": name, "label_platform_ai_platform_io_service": "airflow"}, 1)
            for name in ("pipelines", "project-a", "kube-system")
        ],
        infrastructure.CAPACITY_QUERY: capacity,
        infrastructure.ALLOCATABLE_QUERY: [
            sample({"node": "node-a", "resource": "cpu"}, 7),
            sample({"node": "node-a", "resource": "pods"}, 110),
            sample({"node": "node-b", "resource": "cpu"}, 14),
        ],
        infrastructure.CORDON_QUERY: [sample({"node": "node-a"}, 0), sample({"node": "node-b"}, 1)],
        infrastructure.READY_QUERY: [sample({"node": "node-a"}, 1)],
        "container_cpu_usage_seconds_total": [
            sample({"namespace": "monitoring", "node": "node-a"}, 0.375),
            sample({"namespace": "monitoring", "node": "node-b"}, 0.125),
            sample({"namespace": "project-a"}, 0),
            sample({"namespace": "kube-system"}, 0.25),
            sample({"namespace": "experiments"}, 0.125),
        ],
        "container_memory_working_set_bytes": [
            sample({"namespace": "monitoring"}, 100),
            sample({"namespace": "experiments"}, 40),
        ],
    }

    allocations = [
        sample({"node": "node-a", "namespace": "monitoring", "resource": "cpu"}, 1),
        sample({"node": "node-b", "namespace": "monitoring", "resource": "cpu"}, 2),
        sample({"node": "node-b", "namespace": "project-b", "resource": "memory"}, 1024),
    ]
    for key, rows in {
        "pending_reasons": [sample({"namespace": "project-a", "reason": "Unschedulable"}, 1)],
        "active_pods": [
            sample({"namespace": "pipelines", "pod": "scheduler", "uid": "x", "phase": "Running"}, 1)
        ],
        "images": [
            sample({"namespace": "pipelines", "pod": "scheduler", "uid": "x", "image": "airflow:3.2.2"}, 1),
            sample({"namespace": "pipelines", "pod": "scheduler", "uid": "old", "image": "stale"}, 1),
        ],
        "restarts": [sample({"namespace": "pipelines", "pod": "scheduler", "uid": "x"}, 2)],
        "pod_ready": [sample({"namespace": "pipelines", "pod": "scheduler", "uid": "x"}, 1)],
        "requests": allocations,
        "limits": [sample({"node": "node-b", "namespace": "monitoring", "resource": "cpu"}, 4)],
        "host_cpu": [sample({"nodename": "node-b"}, 3)],
        "pressure": [sample({"node": "node-b", "condition": "MemoryPressure"}, 1)],
        "namespaces": [
            sample({"namespace": name}, 1) for name in ("empty", "argocd", "kube-public", "kube-node-lease")
        ],
        "pods": [
            sample({"namespace": "project-a", "phase": "Pending"}, 1),
            sample({"namespace": "pipelines", "phase": "Running"}, 4),
        ],
    }.items():
        query = infrastructure.DETAIL_QUERIES[key][0]
        if key in {"active_pods", "pod_ready", "images", "restarts"}:
            query = infrastructure.scoped_pod_query(query, {"argocd", "monitoring", "portal"})
        results[query] = rows

    async def get_samples(client, url, *, params):
        requests.append(params)
        query = params["query"]
        if query == infrastructure.DETAIL_QUERIES["host_memory"][0]:
            raise httpx.ReadTimeout("exporter unavailable")
        if query in results:
            samples = results[query]
        else:
            assert query.startswith("sum by (namespace,node)")
            assert 'container!="POD"' in query
            key = next(key for key in results if key.startswith("container_") and key in query)
            samples = results[key]
        return httpx.Response(
            200,
            request=httpx.Request("GET", client.base_url.join(url)),
            json={"status": "success", "data": {"resultType": "vector", "result": samples}},
        )

    monkeypatch.setattr(httpx.AsyncClient, "get", get_samples)
    settings = Settings(
        _env_file=None,
        kubernetes_namespaces={"project-a", "project-b"},
        infrastructure_enabled=True,
        prometheus_url="http://prometheus.test",
    )
    async with AsyncClient(
        transport=ASGITransport(app=create_app(settings)), base_url="http://test"
    ) as client:
        response = await client.request("GET", "/api/v1/infrastructure")

    assert response.status_code == 200
    result = response.json()
    assert result["status"] == "live"
    assert {query["time"] for query in requests} == {
        datetime.fromisoformat(result["evaluated_at"]).timestamp()
    }
    assert [n["allocatable_pods"] for n in result["nodes"]] == [110, None]
    assert [n["cordoned"] for n in result["nodes"]] == [False, True]
    assert len(requests) == 7 + len(infrastructure.DETAIL_QUERIES)
    assert result["running_pods"] == 4 and result["pending_pods"] == 1
    assert result["pending_reasons"] == {"project-a": {"Unschedulable": 1}}
    assert result["requests"] == {"cpu_cores": 3, "memory_bytes": 1024}
    assert result["limits"]["cpu_cores"] == 4
    node = result["nodes"][1]
    assert node["memory_pressure"] is True and node["disk_pressure"] is None
    assert node["host_usage"] == {"cpu_cores": 3, "memory_bytes": None}
    assert node["usage"]["cpu_cores"] == 0.125
    assert node["namespace_usage"]["monitoring"]["cpu_cores"] == 0.125
    assert "experiments" not in node["namespace_usage"]
    assert node["capacity"]["cpu_cores"] == 16
    assert node["requests"]["cpu_cores"] == 2
    assert node["namespace_requests"]["project-b"]["memory_bytes"] == 1024
    assert "project-b" not in result["nodes"][0]["namespace_requests"]
    assert result["capacity"] == {"cpu_cores": 24.0, "memory_bytes": None}
    assert result["allocatable"] == {"cpu_cores": 21.0, "memory_bytes": None}
    assert result["usage"] == {"cpu_cores": 0.875, "memory_bytes": 140.0}
    assert [(node["name"], node["ready"]) for node in result["nodes"]] == [
        ("node-a", True),
        ("node-b", None),
    ]
    groups = {group["name"]: group for group in result["usage_groups"]}
    assert {group: row["usage"]["cpu_cores"] for group, row in groups.items()} == {
        "platform": 0.5,
        "projects": 0.0,
        "system": 0.25,
        "other": 0.125,
    }
    monitoring = next(row for row in groups["platform"]["namespaces"] if row["namespace"] == "monitoring")
    idle = next(row for row in groups["platform"]["namespaces"] if row["namespace"] == "argocd")
    assert idle["pods"] == []
    assert monitoring["service"] == "monitoring" and monitoring["pods"] is None
    added = next(row for row in groups["platform"]["namespaces"] if row["namespace"] == "pipelines")
    assert added["service"] == "airflow"
    assert added["pods"] == [
        {"name": "scheduler", "phase": "Running", "ready": True, "images": ["airflow:3.2.2"], "restarts": 2}
    ]
    assert all(not row["service"] for key in ("system", "projects") for row in groups[key]["namespaces"])
    assert monitoring["requests"]["cpu_cores"] == 3
    assert {"kube-public", "kube-node-lease"} <= {r["namespace"] for r in groups["system"]["namespaces"]}
    counts = {r["namespace"]: r["active_pods"] for group in groups.values() for r in group["namespaces"]}
    assert counts["empty"] == 0 and counts["project-a"] == 1 and counts["project-b"] is None
    assert "empty" in {item["namespace"] for item in groups["other"]["namespaces"]}
    projects = {item["namespace"]: item["usage"] for item in groups["projects"]["namespaces"]}
    assert projects["project-a"] == {"cpu_cores": 0.0, "memory_bytes": None}
    assert projects["project-b"] == {"cpu_cores": None, "memory_bytes": None}

    requests.clear()
    async with AsyncClient(
        transport=ASGITransport(app=create_app(settings)), base_url="http://test"
    ) as client:
        health = await client.request("GET", "/api/v1/infrastructure/health")
    assert health.status_code == 200
    assert len(requests) == 10  # 4 demo node queries, service labels and 5 health metrics
    assert not any(
        "container_cpu_usage" in p["query"] or "kube_pod_container_info" in p["query"] for p in requests
    )
    body = health.json()
    assert "usage_groups" not in body
    assert body["running_pods"] == 4
    states = {s["namespace"]: s["status"] for s in body["services"]}
    assert states["pipelines"] == "Ready" and states["argocd"] == "Idle"
    assert states["monitoring"] == "Unknown"
    assert states == {r["namespace"]: r["service_status"] for r in groups["platform"]["namespaces"]}


async def test_missing_pod_metrics_do_not_mark_namespaces_idle(monkeypatch):
    async def samples(client, query, timestamp):
        if query == infrastructure.DETAIL_QUERIES["namespaces"][0]:
            return [infrastructure.PrometheusSample(metric={"namespace": "default"}, value=[1, "1"])]
        if query == infrastructure.DETAIL_QUERIES["pods"][0]:
            raise httpx.ReadTimeout("missing pod metrics")
        return []

    monkeypatch.setattr(infrastructure, "query_vector", samples)
    snapshot = await infrastructure.read_snapshot("http://prometheus.test", set(), set(), detailed=True)
    other = next(group for group in snapshot.usage_groups if group.name == "other")
    assert other.namespaces[0].active_pods is None
    assert snapshot.running_pods is None


async def test_infrastructure_uses_failed_refresh_response_for_upstream_errors(monkeypatch):
    failure = httpx.ConnectError("connection failed")
    monkeypatch.setattr(infrastructure, "read_snapshot", AsyncMock(side_effect=failure))
    settings = Settings(
        _env_file=None,
        kubernetes_namespaces={"project-a", "project-b"},
        infrastructure_enabled=True,
        prometheus_url="http://prometheus.test",
    )

    async with AsyncClient(
        transport=ASGITransport(app=create_app(settings)), base_url="http://test"
    ) as client:
        response = await client.get("/api/v1/infrastructure")
    assert response.status_code == 503


async def test_service_history_scopes_namespaces_and_preserves_gaps(monkeypatch):
    from app.integrations import platform_services
    from app.integrations.prometheus import PrometheusSample, RangeSeries

    discovery = AsyncMock(
        return_value=[
            PrometheusSample(
                metric={"namespace": name, platform_services.SERVICE_LABEL: "pipeline"}, value=(1, "1")
            )
            for name in ["workflows", "project-a", "kube-system"]
        ]
    )
    monkeypatch.setattr(platform_services, "query_vector", discovery)

    async def query(client, expr, start, end, step):
        assert "project-a" not in expr and "kube-system" not in expr
        assert "workflows" in expr and "monitoring" in expr
        assert end - start == 3600 and step == 300
        return [
            RangeSeries(metric={"namespace": ns}, values=[(start, 0), (end, 4)])
            for ns in ["workflows", "project-a"]
        ]

    monkeypatch.setattr(platform_services, "query_range", query)
    settings = Settings(
        _env_file=None,
        kubernetes_namespaces={"project-a", "project-b"},
        infrastructure_enabled=True,
        prometheus_url="http://prometheus.test",
    )
    async with AsyncClient(
        transport=ASGITransport(app=create_app(settings)), base_url="http://test"
    ) as client:
        result = (await client.get("/api/v1/infrastructure/services/history")).json()["namespaces"]
    assert "project-a" not in result and "kube-system" not in result
    assert len(result["workflows"]) == 13
    assert result["workflows"][0]["cpu_cores"] == 0
    assert result["workflows"][1]["cpu_cores"] is None
    assert result["workflows"][-1]["memory_bytes"] == 4


def test_platform_sync_only_returns_operational_fields(monkeypatch):
    from contextlib import nullcontext
    from types import SimpleNamespace

    from app.integrations import deployments

    monkeypatch.setattr(deployments, "_core_api", lambda *_: nullcontext(object()))

    def listing(api, selector):
        assert selector == "!platform.ai-platform.io/project"
        yield {
            "metadata": {"name": "portal"},
            "spec": {"destination": {"namespace": "portal"}},
            "status": {
                "sync": {"status": "Synced", "revision": "abc"},
                "health": {"status": "Healthy"},
                "operationState": {
                    "message": "sensitive detail",
                    "syncResult": {
                        "resources": [
                            {
                                "kind": "Job",
                                "name": "portal-verify",
                                "hookType": "PostSync",
                                "hookPhase": "Failed",
                                "message": "sensitive",
                            }
                        ]
                    },
                },
            },
        }

    monkeypatch.setattr(deployments, "applications", listing)
    result = deployments.platform_sync(SimpleNamespace(kubernetes_mode="in-cluster", kubeconfig=None))
    assert result == {
        "portal": [
            dict(
                name="portal",
                sync="Synced",
                health="Healthy",
                revision="abc",
                verification="Failed",
                checked=None,
                started=None,
                deployed=None,
                operation=None,
            )
        ]
    }


async def test_nfs_history_preserves_gaps_and_rejects_multiple_collectors(monkeypatch):
    from types import SimpleNamespace

    from app.integrations import nfs_usage

    monkeypatch.setattr(nfs_usage, "time", SimpleNamespace(time=lambda: 720000))
    row = SimpleNamespace(values=[(712800, 0), (716400, float("nan")), (720000, 123.0)])
    read = AsyncMock(return_value=[row])
    monkeypatch.setattr(nfs_usage.prometheus, "query_range", read)
    points = await nfs_usage.history("http://prometheus.test", "7d")
    assert len(points) == 169 and list(points.values())[-3:] == [0, None, 123.0]
    _, query, start, end, step = read.await_args.args
    assert step == 3600 and end - start == 7 * 86400
    assert "platform_nfs_scan_timestamp_seconds" in query
    read.return_value = [row, row]
    with pytest.raises(ValueError):
        await nfs_usage.history("http://prometheus.test", "1h")
