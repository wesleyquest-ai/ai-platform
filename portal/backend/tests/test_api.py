import pytest
from httpx import ASGITransport, AsyncClient

from app.main import Settings, create_app

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend():
    return "asyncio"


@pytest.fixture
async def client():
    transport = ASGITransport(app=create_app(Settings(_env_file=None)))
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        yield client


async def test_health_and_openapi(client):
    assert (await client.get("/api/v1/health")).json() == {"status": "ok"}
    assert (await client.get("/docs")).status_code == 200
    assert "/api/v1/projects/{project_id}" in (await client.get("/openapi.json")).json()["paths"]


@pytest.mark.parametrize(
    "endpoint",
    [
        "overview/summary",
        "overview/resources",
        "overview/services",
        "overview/activities",
        "projects",
        "projects/project-a",
        "workspaces",
    ],
)
async def test_demo_api_contract(client, endpoint):
    response = await client.get(f"/api/v1/{endpoint}")
    assert response.status_code == 200
    assert response.json()["demo"] is True


async def test_summary_counts_match_the_lists(client):
    summary = (await client.get("/api/v1/overview/summary")).json()
    projects = (await client.get("/api/v1/projects")).json()["items"]
    workspaces = (await client.get("/api/v1/workspaces")).json()["items"]
    assert summary["total_projects"] == len(projects)
    assert summary["active_workspaces"] == sum(item["status"] == "Running" for item in workspaces)


async def test_project_quotas_and_missing_project(client):
    detail = (await client.get("/api/v1/projects/project-b")).json()
    assert detail["project"]["namespace"] == "project-b"
    assert detail["cpu"] == {"requested": 6, "quota": 8, "actual": 3.2, "unit": "cores"}
    assert any(workload["reason"] for workload in detail["workloads"])
    assert (await client.get("/api/v1/projects/missing")).status_code == 404


async def test_configured_service_url_is_returned():
    settings = Settings(_env_file=None, service_urls={"argocd": "https://argocd.example.test"})
    transport = ASGITransport(app=create_app(settings))
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        services = (await client.get("/api/v1/overview/services")).json()["items"]
    assert (
        next(item for item in services if item["name"] == "Argo CD")["url"]
        == "https://argocd.example.test/"
    )
