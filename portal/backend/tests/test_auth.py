from datetime import UTC, datetime
from unittest.mock import AsyncMock, Mock

import pytest
from anyio import run
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.core.auth import Principal
from app.core.schemas import (
    ComputeResources,
    InfrastructureNode,
    InfrastructureSnapshot,
    InfrastructureUsageGroup,
)
from app.integrations import infrastructure, kubernetes
from app.main import Settings, create_app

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


def sign_in(client, *, admin=False, roles=None):
    auth = client.app.state.authentication
    groups = ["/platform-admin"] if admin else []
    user = Principal.from_claims({"sub": "tester", "preferred_username": "tester", "groups": groups})
    if auth.memberships is None:
        auth.memberships = Mock(roles=AsyncMock())
    auth.memberships.roles.return_value = roles or {}
    token = run(auth.sessions.add, user)
    client.cookies.set(auth.session_cookie, token)
    return token


@pytest.mark.parametrize(
    ("admin", "roles", "expected"),
    [
        (False, {"project-a": "viewer"}, {"project-a"}),
        (False, {"project-b": "developer"}, {"project-b"}),
        (False, {"project-a": "owner"}, {"project-a"}),
        (True, {}, {"project-a", "project-b", "model-evaluation"}),
        (False, {}, set()),
    ],
)
def test_project_scopes_are_enforced_by_api(admin, roles, expected):
    client = TestClient(configured_app(), base_url=ORIGIN)
    assert client.get(f"{API}/health").status_code == 200
    assert client.get(f"{API}/projects").status_code == 401
    sign_in(client, admin=admin, roles=roles)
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
    monkeypatch.setattr("app.integrations.prometheus.read_usage", read_usage)
    client = TestClient(configured_app(kubernetes_mode="in-cluster"), base_url=ORIGIN)
    sign_in(client, roles={"project-a": "developer"})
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
    sign_in(client, roles={"project-a": "developer"})
    assert client.get(f"{API}/infrastructure").status_code == 403
    assert client.get(f"{API}/infrastructure/services/history").status_code == 403
    read_snapshot.assert_not_called()
    summary = client.get(f"{API}/infrastructure/summary").json()
    assert set(summary) == {"status", "evaluated_at", "capacity", "allocatable", "usage", "platform_usage"}
    assert summary["platform_usage"] == platform.model_dump()
    sign_in(client, admin=True)
    assert client.get(f"{API}/infrastructure").json()["nodes"][0]["name"] == "node-a"


def test_logout_validates_origin_and_revokes_server_session(monkeypatch):
    client = TestClient(configured_app(), base_url=ORIGIN)
    auth = client.app.state.authentication
    monkeypatch.setattr(auth.client, "load_server_metadata", AsyncMock(return_value={}))
    token = sign_in(client, roles={"project-a": "developer"})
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
    from app.core.schemas import NamespaceUsage
    from app.integrations.prometheus import PrometheusSample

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
    monkeypatch.setattr(
        kubernetes,
        "list_nodes",
        Mock(return_value=[InfrastructureNode(name="a", ready=True, allocatable=ComputeResources())]),
    )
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
            kubernetes_namespaces={"project-a", "project-b"},
            infrastructure_enabled=True,
            prometheus_url="http://prometheus.test",
            kubernetes_mode="in-cluster",
        ),
        base_url=ORIGIN,
    )
    url = f"{API}/overview/usage"
    assert client.get(url).status_code == 401
    sign_in(client, admin=True)
    admin = client.get(url).json()
    assert admin["membership"]["project_count"] == 0
    assert set(admin["projects"]) == {"project-a", "project-b"}
    sign_in(client, roles={"project-a": "developer"})
    member = client.get(url).json()
    assert set(member["projects"]) == {"project-a"}
    assert member["projects"]["project-a"]["limits"]["cpu_cores"] == 2
    sign_in(client, admin=True, roles={"project-a": "developer", "not-configured": "viewer"})
    result = client.get(url).json()
    assert "usage_groups" not in result and "nodes" not in result
    assert result["membership"] == {
        "project_count": 1,
        "usage": {"cpu_cores": 1, "memory_bytes": 20},
        "limits": {"cpu_cores": 2, "memory_bytes": 40},
    }
    sign_in(client, roles={"project-a": "owner", "project-b": "viewer"})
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


def catalog_project(key):
    return {
        "id": key,
        "name": key.upper(),
        "development": {
            "cpuRequestMillis": 1000,
            "cpuLimitMillis": 2000,
            "memoryRequestMiB": 1024,
            "memoryLimitMiB": 2048,
            "pods": 10,
        },
    }


def test_catalog_rotates_in_place_and_preserves_sessions(tmp_path, monkeypatch):
    import json

    from app.core.schemas import KubernetesProject, KubernetesProjects

    def read(namespaces, *_):
        return KubernetesProjects(
            items=[
                KubernetesProject(id=n, name=n, namespace=n, status="No workloads", pod_count=0)
                for n in sorted(namespaces)
            ]
        )

    monkeypatch.setattr(kubernetes, "read_projects", read)
    path = tmp_path / "projects.json"
    app = configured_app(projects_file=path, kubernetes_mode="in-cluster")
    admin, member = (TestClient(app, base_url=ORIGIN) for _ in range(2))
    token = sign_in(admin, admin=True)
    sign_in(member, roles={"project-a": "developer"})
    url = f"{API}/projects"
    assert admin.get(url).status_code == 503
    projects = {key: catalog_project(key) for key in ("project-a", "project-b")}
    path.write_text(json.dumps(projects))
    assert len(admin.get(url).json()["items"]) == 2
    assert member.get(url).json()["items"][0]["name"] == "PROJECT-A"
    pending = tmp_path / "replacement"
    projects["project-c"] = catalog_project("project-c")
    pending.write_text(json.dumps(projects))
    pending.replace(path)
    assert [p["id"] for p in admin.get(url).json()["items"]] == list(projects)
    assert admin.cookies.get(app.state.authentication.session_cookie) == token
    assert [p["id"] for p in member.get(url).json()["items"]] == ["project-a"]
    assert member.get(url + "/project-c").status_code == 403
    assert member.get(url + "/project-c/usage").status_code == 403
    for suffix in (
        "history",
        "pod-metrics",
        "inventory/events",
        "inventory/workloads",
        "inventory/storage",
    ):
        assert member.get(f"{url}/project-c/{suffix}").status_code == 403
    path.write_text("{}")
    assert admin.get(url).json()["items"] == []
    assert admin.get(url + "/project-a").status_code == 404
    assert admin.get(url + "/project-a/usage").status_code == 404
    path.write_text("invalid")
    assert admin.get(url).status_code == 503


def test_project_write_permissions_and_delete_guards(tmp_path, monkeypatch):
    import json

    from app.integrations import gitops

    path = tmp_path / "projects.json"
    (tmp_path / "pool.json").write_text('{"cpuMillis":0,"memoryMiB":0}')
    node = InfrastructureNode(
        name="a", ready=True, cordoned=False, allocatable=ComputeResources(cpu_cores=1, memory_bytes=2**30)
    )
    read = Mock(return_value=[node])
    monkeypatch.setattr(kubernetes, "list_nodes", read)
    existing = catalog_project("project-a")
    path.write_text(json.dumps({"project-a": existing}))
    app = configured_app(
        projects_file=path,
        kubernetes_mode="in-cluster",
        gitops_repository="example/gitops",
        gitops_write_token="test-value",
        infrastructure_enabled=True,
        prometheus_url="http://prometheus.test",
    )
    client = TestClient(app, base_url=ORIGIN)
    url = f"{API}/admin/projects"
    headers = {"Origin": ORIGIN}
    create = {"id": "project-c", "action": "create", "project": catalog_project("project-c")}
    post = AsyncMock(return_value={"commit": "abcdef", "url": "https://example.test/commit"})
    monkeypatch.setattr(gitops, "commit", post)
    assert client.get(url).status_code == 401
    sign_in(client, roles={"project-a": "developer"})
    assert client.get(url).status_code == 403
    assert client.post(url, json=create, headers=headers).status_code == 403
    sign_in(client, admin=True)
    assert client.get(url).json() == {
        "enabled": True,
        "projects": {"project-a": existing},
        "deleted": [],
    }
    assert client.get(url + "/quota-defaults").status_code == 503
    (tmp_path / "limit-range.yaml").write_text(
        "kind: LimitRange\nspec:\n  limits:\n    - type: Container\n"
        "      defaultRequest: {cpu: 100m, memory: 128Mi}\n"
        "      default: {cpu: 500m, memory: 512Mi}\n"
    )
    assert client.get(url + "/quota-defaults").json()["cpuLimitMillis"] == 500
    for bad_id in [
        "",
        " ",
        "project-한글",
        "project-A",
        "project-a ",
        " project-a",
        "project-1 2",
        "project-c\n",
        "project-1_",
        "project--x",
        "project-x-",
        "project-" + "x" * 47,
        123,
        None,
    ]:
        assert client.post(url, json={**create, "id": bad_id}, headers=headers).status_code == 422
    assert client.post(url, json=create).status_code == 403
    invalid = catalog_project("project-c")
    invalid["development"]["cpuLimitMillis"] = 10
    assert client.post(url, json={**create, "project": invalid}, headers=headers).status_code == 422
    assert client.post(url, json={**create, "id": "project-a"}, headers=headers).status_code == 409
    pool_url = f"{API}/admin/resource-pool"
    pool_file = tmp_path / "pool.json"
    baseline = {"cpuMillis": 0, "memoryMiB": 0}
    reserve = {"previous": baseline, "reserved": {"cpuMillis": 1, "memoryMiB": 0}}
    assert client.get(pool_url).json() == baseline
    assert client.post(pool_url, json=reserve).status_code == 403
    assert client.post(pool_url, json=reserve, headers=headers).status_code == 422
    pool_file.unlink()
    assert client.post(url, json=create, headers=headers).status_code == 503
    pool_file.write_text(json.dumps(baseline))
    # The existing project consumes the full budget.
    assert client.post(url, json=create, headers=headers).status_code == 422
    for field, value in (("cpuRequestMillis", 1001), ("memoryRequestMiB", 1025)):
        for action in ("create", "update"):
            project = catalog_project("project-c" if action == "create" else "project-a")
            project["development"][field] = value
            body = {"id": project["id"], "action": action, "project": project}
            if action == "update":
                body["previous"] = existing
            result = client.post(url, json=body, headers=headers)
            assert result.status_code == 422 and "allocatable" in result.json()["detail"]
    node.allocatable.cpu_cores = None
    assert client.post(url, json=create, headers=headers).status_code == 503
    node.allocatable.cpu_cores = 1
    read.side_effect = ValueError("bad sample")
    assert client.post(url, json=create, headers=headers).status_code == 503
    read.side_effect = None
    post.assert_not_called()
    node.allocatable = ComputeResources(cpu_cores=2, memory_bytes=2**31)
    assert client.post(pool_url, json=reserve, headers=headers).status_code == 200
    pool_file.write_text(json.dumps(reserve["reserved"]))
    assert client.post(pool_url, json=reserve, headers=headers).status_code == 409
    assert client.post(url, json=create, headers=headers).status_code == 422
    pool_file.write_text(json.dumps(baseline))
    result = client.post(url, json=create, headers=headers)
    assert result.status_code == 200 and "group_ready" not in result.json()
    read.reset_mock()
    assert post.await_args.args[-1] == "tester"
    assert post.await_args.args[0].project.storageQuota.model_dump() == {"claims": 10, "requestsGi": 100}
    update = {
        "id": "project-a",
        "action": "update",
        "previous": existing,
        "project": {**existing, "name": "Changed"},
    }
    assert client.post(url, json=update, headers=headers).status_code == 200
    delete = {"id": "project-a", "action": "delete", "previous": existing}
    assert client.post(url, json=delete, headers=headers).status_code == 422
    delete["confirmation"] = "project-a"
    # A stale UI must never turn Archive into a permanent operation.
    assert client.post(url, json=delete, headers=headers).status_code == 422
    delete["action"] = "purge"
    assert (
        client.post(url, json={**delete, "confirmation": "project-b"}, headers=headers).status_code == 422
    )
    assert client.post(url, json=delete, headers=headers).status_code == 409
    assert post.await_count == 3
    read.assert_not_called()
    assert json.loads(path.read_text()) == {"project-a": existing}


def test_admin_without_writer_token_is_read_only(tmp_path):
    path = tmp_path / "projects.json"
    path.write_text("{}")
    app = configured_app(
        projects_file=path,
        kubernetes_mode="in-cluster",
        gitops_repository="example/gitops",
        gitops_write_token=None,
    )
    client = TestClient(app, base_url=ORIGIN)
    sign_in(client, admin=True)
    url = f"{API}/admin/projects"
    assert client.get(url).json()["enabled"] is False
    create = {"id": "project-c", "action": "create", "project": catalog_project("project-c")}
    assert client.post(url, headers={"Origin": ORIGIN}, json=create).status_code == 503


def test_management_admin_and_origin(tmp_path, monkeypatch):
    import json

    from app import db

    path = tmp_path / "projects.json"
    path.write_text(json.dumps({"project-a": catalog_project("project-a")}))
    client = TestClient(
        configured_app(
            projects_file=path,
            kubernetes_mode="in-cluster",
        ),
        base_url=ORIGIN,
    )
    store = AsyncMock()
    store.members.return_value = [db.Member(id="uid", username="dev", role="developer")]
    client.app.state.authentication.memberships = store
    state = Mock(return_value="Active")
    monkeypatch.setattr(kubernetes, "quota_status", state)
    url = API + "/admin/projects/project-a"
    sign_in(client, roles={"project-a": "developer"})
    assert client.post(url + "/group", headers={"Origin": ORIGIN}).status_code == 404
    for suffix in ("/members", "/state", "/delete-check"):
        assert client.get(url + suffix).status_code == 403
    sign_in(client, admin=True)
    assert client.get(url + "/state").json()["state"] == "Active"
    assert state.call_args.args[3]["pods"] == "10"
    url += "/members"
    edit = {"action": "add", "username": "dev"}
    assert client.post(url, json=edit).status_code == 403
    assert client.get(url.replace("project-a", "project-z")).status_code == 404
    store.members.assert_not_called()
    assert client.get(url).json() == [{"id": "uid", "username": "dev", "role": "developer"}]
    assert client.post(url, json=edit, headers={"Origin": ORIGIN}).status_code == 200
    store.edit.assert_awaited_once()
    counts = {"controllers": 0, "pods": 1, "claims": 2}
    monkeypatch.setattr("app.integrations.drain.preview", Mock(return_value=counts))
    assert client.get(API + "/admin/projects/project-a/delete-check").json() == counts


@pytest.mark.parametrize(
    "field,used,minimum",
    [
        ("cpuRequestMillis", "749500u", 750),
        ("cpuLimitMillis", "1.5", 1500),
        ("memoryRequestMiB", "786431Ki", 768),
        ("memoryLimitMiB", "1.5Gi", 1536),
        ("pods", "4", 4),
    ],
)
def test_quota_reduction(tmp_path, monkeypatch, field, used, minimum):
    import json

    from app.integrations import gitops
    from app.quota import FIELDS

    path = tmp_path / "projects.json"
    (tmp_path / "pool.json").write_text('{"cpuMillis":0,"memoryMiB":0}')
    old = catalog_project("project-a")
    path.write_text(json.dumps({"project-a": old}))
    client = TestClient(
        configured_app(
            projects_file=path,
            kubernetes_mode="in-cluster",
            gitops_repository="example/gitops",
            gitops_write_token="stub",
            infrastructure_enabled=True,
            prometheus_url="http://prometheus.test",
        ),
        base_url=ORIGIN,
    )
    snapshot = Mock(
        nodes=[
            InfrastructureNode(
                name="a",
                ready=True,
                cordoned=False,
                allocatable=ComputeResources(cpu_cores=4, memory_bytes=4 * 2**30),
            )
        ]
    )
    monkeypatch.setattr(kubernetes, "list_nodes", Mock(return_value=snapshot.nodes))
    post = AsyncMock(return_value={"commit": "abc", "url": "example"})
    monkeypatch.setattr(gitops, "commit", post)
    key = next(k for k, (f, _) in FIELDS.items() if f == field)
    values = dict.fromkeys(FIELDS, "0")
    values[key] = used
    read = Mock(return_value=values)
    monkeypatch.setattr(kubernetes, "quota_used", read)
    url = API + "/admin/projects"
    allocated = url + "/project-a/allocated"
    sign_in(client, roles={"project-a": "developer"})
    assert client.get(allocated).status_code == 403
    assert client.get(url + "/quota-defaults").status_code == 403
    read.assert_not_called()
    sign_in(client, admin=True)
    assert client.get(allocated).json()[field] == minimum

    def change(value):
        new = {**old, "development": {**old["development"], field: value}}
        return client.post(
            url,
            headers={"Origin": ORIGIN},
            json={"action": "update", "id": "project-a", "previous": old, "project": new},
        )

    assert change(minimum - 1).status_code == 422
    read.return_value = {}
    assert change(minimum).status_code == 503
    read.side_effect = OSError()
    assert change(minimum).status_code == 503
    post.assert_not_called()
    read.side_effect = None
    read.return_value = values
    assert change(minimum).status_code == 200
    post.assert_awaited_once()


def test_project_workspace_access(tmp_path, monkeypatch):
    from app.core.schemas import KubernetesProjectDetail

    path = tmp_path / "projects.json"
    import json

    path.write_text(json.dumps({"project-a": catalog_project("project-a")}))
    app = configured_app(
        projects_file=path,
        kubernetes_mode="in-cluster",
        workspace_enabled=True,
        workspace_images={"python": "example.test/image@sha256:" + "a" * 64},
        workspace_domain="ws.example.test",
        session_redis_url="redis://localhost",
        database_url="postgresql://localhost/demo",
    )
    from app.core.auth import ExpiringStore

    app.state.authentication.sessions = ExpiringStore(60, 4)
    app.state.authentication.memberships = Mock(roles=AsyncMock())
    client = TestClient(app, base_url=ORIGIN)
    monkeypatch.setattr(
        kubernetes,
        "read_project",
        Mock(
            return_value=KubernetesProjectDetail(
                namespace="project-a", status="No workloads", pods=[], quotas=[]
            )
        ),
    )
    sign_in(client, roles={"project-b": "developer"})
    assert client.get(f"{API}/projects/project-a").status_code == 403
    sign_in(client, roles={"project-a": "viewer"})
    viewer = client.get(f"{API}/projects/project-a").json()
    assert not viewer.get("native_workspaces")
    sign_in(client, roles={"project-a": "developer"})
    detail = client.get(f"{API}/projects/project-a").json()
    assert detail["native_workspaces"]


@pytest.mark.parametrize("previous", [None, {"requestsGi": 120, "claims": 5}])
def test_storage_only_change(tmp_path, monkeypatch, previous):
    import json
    from decimal import Decimal

    from app.integrations import gitops

    old = catalog_project("project-a")
    if previous:
        old["storageQuota"] = previous
    path = tmp_path / "projects.json"
    path.write_text(json.dumps({"project-a": old}))
    client = TestClient(
        configured_app(
            projects_file=path,
            kubernetes_mode="in-cluster",
            gitops_repository="example/gitops",
            gitops_write_token="stub",
        ),
        base_url=ORIGIN,
    )
    sign_in(client, admin=True)
    write = AsyncMock(return_value={"commit": "ok"})
    monkeypatch.setattr(gitops, "commit", write)
    count = previous["claims"] if previous else 10
    usage = Mock(return_value=(count, Decimal(40 * 2**30 + 1)))
    monkeypatch.setattr(kubernetes, "pvc_requests", usage)

    def update(size):
        return client.post(
            API + "/admin/projects",
            headers={"Origin": ORIGIN},
            json={
                "action": "update",
                "id": "project-a",
                "previous": old,
                "project": {**old, "storageQuota": {"requestsGi": size, "claims": count}},
            },
        )

    assert update(40).status_code == 422
    usage.assert_called_once_with("project-a-dev", "in-cluster", None)
    usage.return_value = (count + 1, Decimal(0))
    assert update(41).status_code == 422
    usage.side_effect = OSError()
    assert update(41).status_code == 503
    write.assert_not_called()
    usage.side_effect = None
    usage.return_value = (count, Decimal(41 * 2**30))
    assert update(41).status_code == 200
    write.assert_awaited_once()


def test_verified_realm_move_preserves_identity_but_validates_new_issuer():
    old = "https://old.example.org/realms/ai-platform"
    auth = configured_app(identity_issuer=old).state.authentication
    assert auth.issuer == old
    assert auth.oidc_issuer == "https://login.example.test/realms/ai-platform"
    with pytest.raises(ValidationError):
        configured_app(identity_issuer="https://old.example.org/realms/another")
