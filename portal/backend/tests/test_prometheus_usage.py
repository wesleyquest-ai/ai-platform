from unittest.mock import AsyncMock

import httpx
import pytest
from httpx import ASGITransport, AsyncClient
from pydantic import HttpUrl

from app.integrations import prometheus
from app.main import Settings, create_app

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend():
    return "asyncio"


def prom_response(values):
    return httpx.Response(
        200, json={"status": "success", "data": {"resultType": "vector", "result": values}}
    )


async def test_usage_queries_are_namespaced_and_share_evaluation_time(monkeypatch):
    requests = []

    async def http_get(client, url, *, params):
        requests.append(params)
        assert url == "api/v1/query"
        assert client.base_url == httpx.URL("http://prometheus.test/")
        assert 'namespace="project-a"' in params["query"]
        assert 'container!="POD"' in params["query"]
        values = []
        if "container_cpu_usage_seconds_total" in params["query"]:
            assert "[5m]" in params["query"]
            values = [{"value": [params["time"], "0"]}]
        response = prom_response(values)
        response.request = httpx.Request("GET", "http://prometheus.test/api/v1/query")
        return response

    monkeypatch.setattr(httpx.AsyncClient, "get", http_get)
    usage = await prometheus.read_usage(HttpUrl("http://prometheus.test"), "project-a")
    assert usage.cpu_cores.model_dump() == {"status": "available", "value": 0.0}
    assert usage.memory_bytes.model_dump() == {"status": "no_data", "value": None}
    assert len(requests) == 2
    assert {request["time"] for request in requests} == {usage.evaluated_at.timestamp()}


@pytest.mark.parametrize("value", ["NaN", "+Inf", "-1"])
async def test_invalid_metric_is_unavailable(value):
    def upstream(request):
        response = prom_response([{"value": [1, value]}])
        response.request = request
        return response

    async with AsyncClient(
        transport=httpx.MockTransport(upstream), base_url="http://prometheus.test"
    ) as client:
        reading = await prometheus._read_metric(client, "metric", 1)
    assert reading.status == "unavailable"
    assert reading.value is None


async def test_upstream_http_failure_is_unavailable():
    transport = httpx.MockTransport(lambda request: httpx.Response(503, request=request))
    async with AsyncClient(transport=transport, base_url="http://prometheus.test") as client:
        reading = await prometheus._read_metric(client, "metric", 1)
    assert reading.status == "unavailable"


async def test_usage_endpoint_requires_an_allowed_live_namespace(monkeypatch):
    read_usage = AsyncMock(wraps=prometheus.read_usage)
    monkeypatch.setattr(prometheus, "read_usage", read_usage)
    for mode, project, expected in [
        ("demo", "project-a", 404),
        ("kubeconfig", "other", 404),
        ("kubeconfig", "project-a", 200),
    ]:
        app = create_app(
            Settings(_env_file=None, kubernetes_namespaces={"project-a"}, kubernetes_mode=mode)
        )
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            response = await client.get(f"/api/v1/projects/{project}/usage")
        assert response.status_code == expected
        if expected == 200:
            assert response.json()["cpu_cores"] == {"status": "not_configured", "value": None}
    read_usage.assert_awaited_once_with(None, "project-a")


@pytest.mark.parametrize("window", ["1h", "6h", "24h", "7d"])
async def test_range_has_bounded_steps_and_missing_samples(monkeypatch, window):
    async def get(client, url, *, params):
        assert url == "api/v1/query_range"
        assert 'namespace="project-a"' in params["query"]
        assert params["end"] - params["start"] == prometheus.WINDOWS[window][0]
        result = []
        if "container_cpu" in params["query"]:
            result = [{"values": [[params["start"], "0"], [params["end"], "0.5"]]}]
        return httpx.Response(
            200,
            request=httpx.Request("GET", "http://prometheus.test"),
            json={"status": "success", "data": {"resultType": "matrix", "result": result}},
        )

    monkeypatch.setattr(httpx.AsyncClient, "get", get)
    points = await prometheus.read_history(HttpUrl("http://prometheus.test"), "project-a", window)
    assert len(points) <= 169
    assert points[0].cpu == 0 and points[1].cpu is None
    assert points[-1].cpu == 0.5 and points[-1].memory is None


async def test_pod_metrics_merge_by_name(monkeypatch):
    async def get(client, url, *, params):
        assert 'namespace="project-b"' in params["query"]
        assert "sum by (pod)" in params["query"]
        pod = "worker" if "container_cpu" in params["query"] else "batch"
        response = prom_response([{"metric": {"pod": pod}, "value": [1, "2"]}])
        response.request = httpx.Request("GET", "http://prometheus.test")
        return response

    monkeypatch.setattr(httpx.AsyncClient, "get", get)
    result = await prometheus.read_pod_metrics(HttpUrl("http://prometheus.test"), "project-b")
    assert result["worker"].cpu == 2 and result["worker"].memory is None
    assert result["batch"].cpu is None and result["batch"].memory == 2


async def test_cluster_history_aggregates_all_nodes_and_preserves_gaps(monkeypatch):
    async def samples(client, query, start, end, step):
        assert query.startswith("sum(") and 'namespace!=""' in query
        assert "namespace,node,pod,container" in query and "node=" not in query
        return [prometheus.RangeSeries(values=[(start, 0), (end, 2)])]

    monkeypatch.setattr(prometheus, "query_range", samples)
    points = await prometheus.read_history(HttpUrl("http://prometheus.test"), None, "6h")
    assert len(points) == 73
    assert points[0].cpu == 0 and points[1].memory is None and points[-1].cpu == 2


async def test_cluster_history_disabled_and_invalid_window():
    app = create_app(Settings(_env_file=None, kubernetes_mode="demo"))
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        assert (await client.get("/api/v1/overview/history")).status_code == 503
        assert (await client.get("/api/v1/overview/history?window=2y")).status_code == 422
