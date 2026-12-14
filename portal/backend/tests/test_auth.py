from datetime import UTC, datetime
from unittest.mock import AsyncMock, Mock

import pytest
from anyio import run
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.auth import Principal
from app.integrations import infrastructure, kubernetes
from app.main import Settings, create_app
from app.schemas import (
    ComputeResources,
    InfrastructureNode,
    InfrastructureSnapshot,
    InfrastructureUsageGroup,
)

ORIGIN = "https://localhost"
API = "/api/v1"


def configured_app(**overrides):
    values = {
        "origin": ORIGIN,
        "oidc_issuer": "https://login.example.test/realms/ai-platform",
        "oidc_client_id": "portal",
        "oidc_client_secret": "test-secret",
        **overrides,
    }
    return create_app(Settings(_env_file=None, **values))


def sign_in(client, groups):
    auth = client.app.state.authentication
    user = Principal.from_claims({"sub": "tester", "preferred_username": "tester", "groups": groups})
    token = run(auth.sessions.add, user)
    client.cookies.set(auth.session_cookie, token)
    return token


@pytest.mark.parametrize(
    ("groups", "expected"),
    [
        (["/projects/project-a", "platform-admin"], {"project-a"}),
        (["/projects/project-b", "/projects/project-b/deeper"], {"project-b"}),
        (["/platform-admin"], {"project-a", "project-b", "model-evaluation"}),
        ([], set()),
    ],
)
def test_project_scopes_are_enforced_by_api(groups, expected):
    client = TestClient(configured_app(), base_url=ORIGIN)
    assert client.get(f"{API}/health").status_code == 200
    assert client.get(f"{API}/projects").status_code == 401
    sign_in(client, groups)
    assert {p["id"] for p in client.get(f"{API}/projects").json()["items"]} == expected
    for path in ("workspaces", "overview/activities"):
        assert {item["project"] for item in client.get(f"{API}/{path}").json()["items"]} <= expected
    for project in ("project-a", "project-b"):
        detail = client.get(f"{API}/projects/{project}")
        assert detail.status_code == (200 if project in expected else 403)
        usage = client.get(f"{API}/projects/{project}/usage")
        assert usage.status_code == (404 if project in expected else 403)


def test_forbidden_live_project_never_reaches_kubernetes_or_prometheus(monkeypatch):
    read_project = Mock()
    read_usage = AsyncMock()
    monkeypatch.setattr(kubernetes, "read_project", read_project)
    monkeypatch.setattr("app.main.prometheus.read_usage", read_usage)
    client = TestClient(configured_app(kubernetes_mode="in-cluster"), base_url=ORIGIN)
    sign_in(client, ["/projects/project-a"])
    assert client.get(f"{API}/projects/project-b").status_code == 403
    assert client.get(f"{API}/projects/project-b/usage").status_code == 403
    read_project.assert_not_called()
    read_usage.assert_not_called()


def test_cluster_summary_hides_node_and_namespace_details(monkeypatch):
    totals = ComputeResources(cpu_cores=8, memory_bytes=8589934592)
    platform = ComputeResources(cpu_cores=1, memory_bytes=1024)
    snapshot = InfrastructureSnapshot(
        evaluated_at=datetime.now(UTC),
        capacity=totals,
        allocatable=totals,
        usage=totals,
        nodes=[InfrastructureNode(name="node-a", ready=True, allocatable=totals)],
        usage_groups=[InfrastructureUsageGroup(name="platform", usage=platform, namespaces=[])],
    )
    read_snapshot = AsyncMock(return_value=snapshot)
    monkeypatch.setattr(infrastructure, "read_snapshot", read_snapshot)
    client = TestClient(
        configured_app(infrastructure_enabled=True, prometheus_url="http://prometheus.test"),
        base_url=ORIGIN,
    )
    assert client.get(f"{API}/infrastructure/summary").status_code == 401
    sign_in(client, ["/projects/project-a"])
    assert client.get(f"{API}/infrastructure").status_code == 403
    read_snapshot.assert_not_called()
    summary = client.get(f"{API}/infrastructure/summary").json()
    assert set(summary) == {"status", "evaluated_at", "capacity", "allocatable", "usage", "platform_usage"}
    assert summary["platform_usage"] == platform.model_dump()
    sign_in(client, ["/platform-admin"])
    assert client.get(f"{API}/infrastructure").json()["nodes"][0]["name"] == "node-a"


def test_logout_validates_origin_and_revokes_server_session(monkeypatch):
    client = TestClient(configured_app(), base_url=ORIGIN)
    auth = client.app.state.authentication
    monkeypatch.setattr(auth.client, "load_server_metadata", AsyncMock(return_value={}))
    token = sign_in(client, ["/projects/project-a"])
    assert client.get(f"{API}/auth/session").json()["status"] == "authenticated"
    assert (
        client.post(f"{API}/auth/logout", headers={"Origin": "https://elsewhere.test"}).status_code == 403
    )
    assert client.get(f"{API}/projects").status_code == 200

    result = client.post(f"{API}/auth/logout", headers={"Origin": ORIGIN})
    assert result.status_code == 200
    cookies = result.headers.get_list("set-cookie")
    assert any("__Host-portal_session=" in cookie and "Max-Age=0" in cookie for cookie in cookies)
    client.cookies.set("__Host-portal_session", token)
    assert client.get(f"{API}/projects").status_code == 401


def test_invalid_oidc_configuration_and_unsolicited_callback():
    with pytest.raises(ValidationError):
        Settings(_env_file=None, oidc_client_id="portal")
    with pytest.raises(ValidationError):
        configured_app(origin="http://portal.example.test")
    with pytest.raises(ValidationError):
        configured_app(origin="https://portal.example.test")

    client = TestClient(configured_app(), base_url=ORIGIN)
    result = client.get(f"{API}/auth/callback?code=unexpected", follow_redirects=False)
    assert result.headers["location"] == "/?auth=failed"
    assert client.get(f"{API}/auth/session").json()["status"] == "signed_out"


def test_overview_uses_memberships_even_for_admins(monkeypatch):
    from app.integrations.prometheus import PrometheusSample
    from app.schemas import NamespaceUsage

    totals = ComputeResources(cpu_cores=10, memory_bytes=100)
    snapshot = InfrastructureSnapshot(
        evaluated_at=datetime.now(UTC),
        capacity=totals,
        allocatable=totals,
        usage=totals,
        nodes=[],
        usage_groups=[
            InfrastructureUsageGroup(
                name="projects",
                usage=totals,
                namespaces=[
                    NamespaceUsage(
                        namespace="project-a", usage=ComputeResources(cpu_cores=1, memory_bytes=20)
                    ),
                    NamespaceUsage(
                        namespace="project-b", usage=ComputeResources(cpu_cores=9, memory_bytes=80)
                    ),
                ],
            )
        ],
    )
    monkeypatch.setattr(infrastructure, "read_snapshot", AsyncMock(return_value=snapshot))
    samples = [
        PrometheusSample(metric={"namespace": name, "resource": resource, "type": kind}, value=(1, value))
        for name, resource, kind, value in [
            ("project-a", "limits.cpu", "hard", "2"),
            ("project-a", "limits.memory", "hard", "40"),
            ("project-b", "limits.cpu", "hard", "10"),
        ]
    ]
    monkeypatch.setattr(infrastructure, "query_vector", AsyncMock(return_value=samples))
    client = TestClient(
        configured_app(
            infrastructure_enabled=True,
            prometheus_url="http://prometheus.test",
            kubernetes_mode="in-cluster",
        ),
        base_url=ORIGIN,
    )
    url = f"{API}/overview/usage"
    assert client.get(url).status_code == 401
    sign_in(client, ["/platform-admin"])
    admin = client.get(url).json()
    assert admin["membership"]["project_count"] == 0
    assert set(admin["projects"]) == {"project-a", "project-b"}
    sign_in(client, ["/projects/project-a"])
    member = client.get(url).json()
    assert set(member["projects"]) == {"project-a"}
    assert member["projects"]["project-a"]["limits"]["cpu_cores"] == 2
    sign_in(client, ["/platform-admin", "/projects/project-a", "/projects/not-configured"])
    result = client.get(url).json()
    assert "usage_groups" not in result and "nodes" not in result
    assert result["membership"] == {
        "project_count": 1,
        "usage": {"cpu_cores": 1, "memory_bytes": 20},
        "limits": {"cpu_cores": 2, "memory_bytes": 40},
    }
    sign_in(client, ["/projects/project-a", "/projects/project-b"])
    both = client.get(url).json()["membership"]
    assert both["limits"] == {"cpu_cores": 12, "memory_bytes": None}
    assert both["usage"] == totals.model_dump()
    snapshot.usage_groups[0].namespaces.pop()
    assert client.get(url).json()["membership"]["usage"]["cpu_cores"] is None
    samples.append(
        PrometheusSample(
            metric={"namespace": "project-b", "resource": "pods", "type": "used"}, value=(1, "0")
        )
    )
    assert client.get(url).json()["membership"]["usage"]["cpu_cores"] == 1
