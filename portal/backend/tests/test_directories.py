from types import SimpleNamespace

from fastapi import FastAPI
from fastapi.testclient import TestClient
from test_releases import PROJECT, context

from app.api import projects
from app.core.schemas import KubernetesProjects
from app.services.directories import deployment_page, project_page


def services():
    return [
        dict(
            project=PROJECT,
            service=f"api-{i}",
            environment=env,
            application=f"api-{i}-{env}",
            images=["service:v1"],
            history=[],
            sync="Synced",
            health="Degraded" if i == 9 and env == "prod" else "Healthy",
        )
        for i in range(10)
        for env in ("dev", "prod")
    ]


def test_grouped_deployments_keep_other_environment_and_selection():
    result = deployment_page(
        services(), 1, "dev", "", "Healthy", "", [PROJECT + "/api-3"], "api-8-prod", ""
    )
    assert result["total"] == 10 and len(result["items"]) == 16 and len(result["visible"]) == 8
    assert result["visible"][:2] == ["api-3-dev", "api-9-dev"]
    assert result["selected"]["environment"] == "prod"
    assert result["counterpart"]["application"] == "api-8-dev"
    filtered = deployment_page(services(), 10, "", "api-9", "attention", "", [], "", "")
    assert filtered["page"] == 1 and filtered["visible"] == ["api-9-prod"]
    assert len(filtered["items"]) == 2 and filtered["counts"][""] == 2


def test_project_counts_before_filter():
    result = SimpleNamespace(
        items=[
            SimpleNamespace(
                id=str(i),
                name=f"sample-{i}",
                namespace=f"p-{i}",
                status="Healthy" if i % 2 else "Unavailable",
            )
            for i in range(12)
        ]
    )
    page = project_page(result, 5, 5, "sample", "attention", "name", False)
    assert page["total"] == 6 and page["page"] == 2 and len(page["items"]) == 1
    assert page["counts"] == {"Healthy": 6, "Unavailable": 6}


def test_directory_routes(monkeypatch):
    ctx, user = context()
    app = FastAPI()
    app.include_router(projects.router(ctx))
    client = TestClient(app)
    monkeypatch.setattr(
        projects.deployments, "read", lambda settings, allowed: services() if PROJECT in allowed else []
    )
    assert len(client.get("/deployments").json()) == 20
    assert client.get("/deployments?page=1&status=attention").json()["total"] == 1
    assert client.get("/deployments?page=1&project=other").status_code == 403
    user.projects = []
    user.roles = {}
    assert client.get("/deployments?page=1&release=api-1-dev").json()["selected"] is None
    assert client.get("/projects?page=1").json()["total"] == 0
    assert client.get("/projects").json() == KubernetesProjects(items=[]).model_dump()
