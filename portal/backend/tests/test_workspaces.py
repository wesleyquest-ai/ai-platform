import json
from contextlib import nullcontext
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock
from uuid import uuid4

import pytest
from anyio import run
from fastapi import HTTPException
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.api import editor, workspaces
from app.core.auth import ExpiringStore, Principal
from app.integrations import workspaces as w
from app.main import Settings, create_app

ORIGIN = "https://portal.example.test"
PROJECT = "project-demo"
BASE = "/api/v1/projects/" + PROJECT + "/workspaces"
IMAGE = "example.test/image@sha256:" + "a" * 64
OPTS = {"name": "demo", "image": "python", "cpu": 500, "memory": 1024, "gpu": 0, "home": 10}


def test_manifest():
    options = w.Options(**OPTS)
    owner = w.identity("issuer", "alice")
    claim = w.claim_manifest(owner, options)
    home = SimpleNamespace(
        metadata=SimpleNamespace(**claim["metadata"], uid="uid", deletion_timestamp=None),
        spec=SimpleNamespace(storage_class_name="nfs-workspace"),
    )
    assert w.valid_home(home.metadata)
    service, deploy = w.workloads(home, options, IMAGE)
    pod = deploy["spec"]["template"]["spec"]
    assert pod["nodeSelector"] == {"kubernetes.io/arch": "amd64"}
    assert "imagePullSecrets" not in pod
    _, private = w.workloads(home, options, IMAGE, "workspace-pull")
    private_spec = private["spec"]["template"]["spec"]
    assert private_spec["imagePullSecrets"] == [{"name": "workspace-pull"}]
    assert "workspace-pull" not in json.dumps(private_spec["volumes"])
    with pytest.raises(ValidationError):
        w.Options(**OPTS, pull_secret="other")
    assert not pod["automountServiceAccountToken"]
    editor_container = pod["containers"][0]
    assert editor_container["args"][-1] == "/home/workspace"
    assert editor_container["volumeMounts"][0]["mountPath"] == "/home/workspace"
    assert pod["volumes"][0]["persistentVolumeClaim"]["claimName"] == home.metadata.name
    assert pod["volumes"][2]["persistentVolumeClaim"]["readOnly"]
    assert service["spec"]["selector"] == deploy["spec"]["selector"]["matchLabels"]
    assert "nvidia.com/gpu" not in pod["containers"][0]["resources"]["limits"]
    with pytest.raises(ValidationError):
        w.Options(**OPTS, namespace="identity")
    api = Mock()
    api.read_namespaced_persistent_volume_claim.return_value = home
    ws = w.Workspaces(api, PROJECT, w.identity("issuer", "bob"), {"python": IMAGE})
    with pytest.raises(HTTPException) as exc:
        ws.change(home.metadata.name, "delete")
    assert exc.value.status_code == 404
    api.delete_namespaced_persistent_volume_claim.assert_not_called()
    ws.owner = owner
    ws.apps = Mock()
    ref = SimpleNamespace(uid="uid", kind="PersistentVolumeClaim")
    ws.apps.read_namespaced_deployment.return_value.metadata.owner_references = [ref]
    with pytest.raises(HTTPException):
        ws.change(home.metadata.name, "delete")
    ws.change(home.metadata.name, "stop")
    ws.apps.delete_namespaced_deployment.assert_called_once()
    api.delete_namespaced_persistent_volume_claim.assert_not_called()


@pytest.fixture
def portal(tmp_path, monkeypatch):
    path = tmp_path / "projects.json"
    path.write_text(
        json.dumps(
            {
                PROJECT: {
                    "id": PROJECT,
                    "name": "Demo",
                    "development": {
                        "cpuRequestMillis": 500,
                        "cpuLimitMillis": 1000,
                        "memoryRequestMiB": 512,
                        "memoryLimitMiB": 1024,
                        "pods": 5,
                    },
                }
            }
        )
    )
    settings = Settings(
        _env_file=None,
        origin=ORIGIN,
        oidc_issuer="https://login.example.test/realm",
        oidc_client_id="portal",
        oidc_client_secret="test",
        database_url="postgresql://localhost/demo",
        session_redis_url="redis://localhost",
        projects_file=path,
        kubernetes_mode="in-cluster",
        workspace_enabled=True,
        workspace_images={"python": IMAGE},
        workspace_domain="ws.example.test",
    )
    monkeypatch.setattr(editor, "RedisStore", lambda _, prefix, ttl, schema: ExpiringStore(ttl, 10))
    app = create_app(settings)
    auth = app.state.authentication
    auth.sessions = ExpiringStore(60, 4)
    auth.memberships = Mock(roles=AsyncMock(return_value={PROJECT: "developer"}))
    user = Principal(id="alice", admin=False, name="Alice")
    client = TestClient(app, base_url=ORIGIN)
    client.cookies.set(auth.session_cookie, run(auth.sessions.add, user), domain="portal.example.test")
    manager = Mock()
    manager.list.return_value = {"items": [], "images": ["python"]}
    dep = manager.deployment.return_value
    dep.status.ready_replicas = 1
    dep.metadata.uid = "deployment"
    dep.metadata.deletion_timestamp = None
    for module in (workspaces, editor):
        monkeypatch.setattr(module, "connect", lambda *_: nullcontext(manager))
    return client, manager, auth


def test_personal_workspaces_follow_membership(portal):
    client, manager, auth = portal
    path = "/api/v1/workspaces/mine"
    assert client.get(path).json()["projects"] == {PROJECT: manager.list.return_value}
    auth.memberships.roles.return_value = {PROJECT: "viewer"}
    assert client.get(path).json()["projects"] == {}
    manager.list.assert_called_once()


def test_grants_and_origin(portal):
    client, manager, auth = portal
    assert client.get(BASE).status_code == 200
    assert client.post(BASE, json=OPTS).status_code == 403
    conn = AsyncMock()
    auth.memberships.pool.connection.return_value = nullcontext(conn)
    conn.execute.return_value.fetchone.return_value = {"held": False}
    assert client.post(BASE, json=OPTS, headers={"Origin": ORIGIN}).status_code == 409
    manager.create.assert_not_called()
    conn.execute.return_value.fetchone.return_value = {"held": True}
    manager.create.return_value = "example"
    assert client.post(BASE, json=OPTS, headers={"Origin": ORIGIN}).status_code == 201
    auth.memberships.roles.return_value = {PROJECT: "viewer"}
    assert client.get(BASE).status_code == 403
    assert client.post(BASE, json=OPTS, headers={"Origin": ORIGIN}).status_code == 403
    manager.create.assert_called_once()


def test_settings_endpoint_is_locked_and_owner_scoped(portal):
    client, manager, auth = portal
    conn = AsyncMock()
    auth.memberships.pool.connection.return_value = nullcontext(conn)
    name = f"ws-{uuid4()}"
    url = BASE + "/" + name + "/settings"
    data = {**OPTS, "version": "3"}
    manager.require.return_value.metadata.annotations = {w.SPEC: json.dumps(OPTS)}
    assert client.post(url, json=data).status_code == 403
    conn.execute.return_value.fetchone.return_value = {"held": False}
    assert client.post(url, json=data, headers={"Origin": ORIGIN}).status_code == 409
    manager.configure.assert_not_called()
    conn.execute.return_value.fetchone.return_value = {"held": True}
    assert client.post(url, json=data, headers={"Origin": ORIGIN}).status_code == 200
    manager.require.assert_called_with(name)
    manager.configure.assert_called_once_with(manager.require.return_value, w.SettingsEdit(**data))
    assert conn.execute.call_args.args[1][0] == "verified"
    auth.memberships.roles.return_value = {PROJECT: "viewer"}
    assert client.post(url, json=data, headers={"Origin": ORIGIN}).status_code == 403


def test_ticket_and_revocation(portal):
    client, manager, auth = portal
    uid = uuid4()
    url = f"{BASE}/ws-{uid}/access/open"
    launch = client.post(url, headers={"Origin": ORIGIN}).json()
    target = launch["url"]
    assert target == f"https://{uid}.ws.example.test/_launch"
    manager.require.assert_called_with(f"ws-{uid}")
    data = {"ticket": launch["ticket"]}
    headers = {"Origin": ORIGIN}
    assert client.post(target, data=data, follow_redirects=False).status_code == 403
    response = client.post(target, data=data, headers=headers, follow_redirects=False)
    assert response.status_code == 303
    assert response.headers["location"] == "/?folder=/home/workspace"
    assert "__Host-workspace" in response.cookies
    assert client.post(target, data=data, headers=headers).status_code == 403
    auth.memberships.roles.return_value = {}
    assert client.get(target.replace("/_launch", "/")).status_code == 403
    assert client.post(url, headers=headers).status_code == 403


def test_launch_rejects_duplicate_prefix(portal):
    client, _, _ = portal
    uid = uuid4()
    headers = {"Origin": ORIGIN}
    launch = client.post(f"{BASE}/ws-{uid}/access/open", headers=headers).json()
    wrong = f"https://ws-{uid}.ws.example.test/_launch"
    assert client.post(wrong, data={"ticket": launch["ticket"]}, headers=headers).status_code == 403


def test_editor_proxy(portal, monkeypatch, caplog):
    import threading
    from http.server import BaseHTTPRequestHandler, HTTPServer

    from starlette.websockets import WebSocketDisconnect
    from websockets.sync.server import serve

    client, _, auth = portal
    launch = client.post(f"{BASE}/ws-{uuid4()}/access/open", headers={"Origin": ORIGIN}).json()
    origin = launch["url"].removesuffix("/_launch")
    assert (
        client.post(
            launch["url"],
            data={"ticket": launch["ticket"]},
            headers={"Origin": ORIGIN},
            follow_redirects=False,
        ).status_code
        == 303
    )
    assert client.post(origin + "/_portal/activity", headers={"Origin": ORIGIN}).status_code == 403
    assert client.post(origin + "/_portal/activity", headers={"Origin": origin}).status_code == 204
    assert "isTrusted" in client.get(origin + "/_portal/activity.js").text
    seen = []

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            seen.append(self.headers)
            self.send_response(200)
            self.send_header("Content-Type", "text/html")
            self.send_header("Set-Cookie", "foreign=1")
            self.end_headers()
            self.wfile.write(b'<html><head><script nonce="example"></script></head></html>')

    with HTTPServer(("127.0.0.1", 0), Handler) as server:
        thread = threading.Thread(target=server.handle_request, daemon=True)
        thread.start()
        monkeypatch.setattr(editor, "target", lambda *_: f"127.0.0.1:{server.server_port}/")
        response = client.get(origin + "/", headers={"Authorization": "Bearer private"})
        assert b'<script defer src="/_portal/activity.js" nonce="example"></script>' in response.content
        assert "set-cookie" not in response.headers
        assert "Cookie" not in seen[0] and "Authorization" not in seen[0]
        thread.join(timeout=2)

    def echo(conn):
        conn.send(conn.recv())

    with serve(echo, "127.0.0.1", 0) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        monkeypatch.setattr(editor, "target", lambda *_: f"127.0.0.1:{server.socket.getsockname()[1]}/")
        url = origin.replace("https://", "wss://") + "/socket"
        headers = {"Origin": origin, "Cookie": editor.COOKIE + "=" + client.cookies[editor.COOKIE]}
        for reconnect in ("false", "true"):
            with client.websocket_connect(url + "?reconnection=" + reconnect, headers=headers) as ws:
                ws.send_bytes(b"terminal")
                assert ws.receive_bytes() == b"terminal"
        run(lambda: auth.sessions.get(client.cookies[auth.session_cookie], consume=True))
        with (
            pytest.raises(WebSocketDisconnect),
            client.websocket_connect(
                url + "?reconnection=true&reconnectionToken=private-value", headers=headers
            ),
        ):
            pytest.fail("Revoked session reconnected")
        assert "stage=handshake reason=portal_session_missing_or_expired" in caplog.text
        assert "private-value" not in caplog.text
        server.shutdown()
        thread.join(timeout=2)


def test_policy_fails_closed():
    with pytest.raises(HTTPException, match="isolation"):
        w.check_policies(
            [{"metadata": {"name": "allow-same-namespace-ingress"}, "spec": {"podSelector": {}}}]
        )


def test_role_reconciliation(monkeypatch):
    import os

    from app import db
    from app.services import workspaces as worker

    if not os.getenv("TEST_DATABASE_URL"):
        pytest.skip("requires dedicated test PostgreSQL")

    async def exercise():
        issuer = "https://test/" + str(uuid4())
        store = db.Memberships(os.environ["TEST_DATABASE_URL"], issuer)
        await store.open()
        try:
            ctx = SimpleNamespace(auth=SimpleNamespace(memberships=store))
            await store.login("alice", "alice")
            await store.edit(
                PROJECT, "admin", True, db.Edit(action="add", username="alice", role="developer")
            )
            owner = w.identity(issuer, "alice")
            monkeypatch.setattr(worker, "running", lambda *_: [("ws-test", owner)])
            stop = Mock()
            monkeypatch.setattr(worker, "stop", stop)
            await worker.reconcile(ctx, PROJECT)
            stop.assert_not_called()
            await store.edit(
                PROJECT,
                "admin",
                True,
                db.Edit(
                    action="update",
                    username="alice",
                    member_id="alice",
                    previous="developer",
                    role="viewer",
                ),
            )
            await worker.reconcile(ctx, PROJECT)
            stop.assert_called_once_with(ctx, PROJECT, "ws-test", owner)
        finally:
            await store.pool.close()

    run(exercise)


def test_two_project_members_only_control_their_own_workspace(portal, monkeypatch):
    from starlette.websockets import WebSocketDisconnect

    alice, _, auth = portal
    auth.memberships.pool.connection.return_value = nullcontext(AsyncMock())
    bob = TestClient(alice.app, base_url=ORIGIN)
    user = Principal(id="bob", admin=False, name="Bob")
    bob.cookies.set(auth.session_cookie, run(auth.sessions.add, user), domain="portal.example.test")
    core, apps = Mock(), Mock()
    homes = {}
    for member in ("alice", "bob"):
        claim = w.claim_manifest(w.identity(auth.issuer, member), w.Options(**OPTS))
        meta = SimpleNamespace(**claim["metadata"], uid=str(uuid4()), deletion_timestamp=None)
        homes[meta.name] = SimpleNamespace(
            metadata=meta, spec=SimpleNamespace(storage_class_name="nfs-workspace")
        )

    # Return both claims even when a selector was supplied to exercise the ownership check.
    core.list_namespaced_persistent_volume_claim.return_value.items = list(homes.values())
    apps.list_namespaced_deployment.return_value.items = []
    core.read_namespaced_persistent_volume_claim.side_effect = lambda name, *_args, **_kw: homes[name]

    def deployment(name, *_args, **_kw):
        ref = SimpleNamespace(uid=homes[name].metadata.uid, kind="PersistentVolumeClaim")
        return SimpleNamespace(
            metadata=SimpleNamespace(uid=name, deletion_timestamp=None, owner_references=[ref]),
            status=SimpleNamespace(ready_replicas=1),
        )

    apps.read_namespaced_deployment.side_effect = deployment
    monkeypatch.setattr(w.client, "AppsV1Api", lambda _: apps)
    for module in (workspaces, editor):
        monkeypatch.setattr(
            module,
            "connect",
            lambda ctx, project, owner: nullcontext(
                w.Workspaces(core, project, owner, ctx.settings.workspace_images)
            ),
        )
    headers = {"Origin": ORIGIN}
    for client, other, name in zip((alice, bob), (bob, alice), homes, strict=True):
        assert [row["id"] for row in client.get(BASE).json()["items"]] == [name]
        url = f"{BASE}/{name}"
        for action in ("access/open", "start", "stop", "restart", "delete"):
            assert other.post(f"{url}/{action}", headers=headers).status_code == 404
        ticket = client.post(url + "/access/open", headers=headers).json()
        assert (
            client.post(
                ticket["url"], data={"ticket": ticket["ticket"]}, headers=headers, follow_redirects=False
            ).status_code
            == 303
        )
        origin = ticket["url"].removesuffix("/_launch")
        assert other.get(origin + "/").status_code == 403
        with (
            pytest.raises(WebSocketDisconnect),
            other.websocket_connect(
                origin.replace("https://", "wss://") + "/socket", headers={"Origin": origin}
            ),
        ):
            pytest.fail("Another member connected to a private editor")
    core.delete_namespaced_persistent_volume_claim.assert_not_called()
    apps.delete_namespaced_deployment.assert_not_called()
    apps.patch_namespaced_deployment.assert_not_called()


def test_site_pull_secret(tmp_path, monkeypatch):
    path = tmp_path / "config"
    monkeypatch.setattr(w, "PULL_CONFIG", path)
    api = Mock()
    ws = w.Workspaces(api, PROJECT, "alice", {"python": IMAGE})
    ws.ensure_pull_secret()
    api.read_namespaced_secret.assert_not_called()
    ws.pull_secret = "workspace-pull"
    for invalid in (
        None,
        "{}",
        '{"auths":{"example.test":{"auth":"bad"}}}',
        '{"auths":{"other.test":{"auth":"YTpi"}}}',
    ):
        if invalid:
            path.write_text(invalid)
        with pytest.raises(HTTPException) as exc:
            ws.ensure_pull_secret()
        assert exc.value.status_code == 503
    path.write_text('{"auths":{"example.test":{"auth":"YTpi","extra":"ignored"}}}')
    secret = api.read_namespaced_secret.return_value
    secret.type = "kubernetes.io/dockerconfigjson"
    secret.metadata.deletion_timestamp = None
    secret.metadata.labels = {}
    secret.data = {}
    with pytest.raises(HTTPException):
        ws.ensure_pull_secret()
    api.patch_namespaced_secret.assert_not_called()
    secret.metadata.labels = {w.APP: w.NAME}
    secret.metadata.resource_version = "2"
    ws.ensure_pull_secret()
    name, ns, patch = api.patch_namespaced_secret.call_args.args
    assert (name, ns) == ("workspace-pull", PROJECT + "-dev")
    assert patch[0] == {"op": "test", "path": "/metadata/resourceVersion", "value": "2"}
    secret.data = patch[1]["value"]
    assert json.loads(w.base64.b64decode(secret.data[".dockerconfigjson"])) == {
        "auths": {"example.test": {"auth": "YTpi"}}
    }
    ws.ensure_pull_secret()
    api.patch_namespaced_secret.assert_called_once()
    path.write_text('{"auths":{"example.test":{"auth":"YTpj"}}}')
    ws.ensure_pull_secret()
    assert api.patch_namespaced_secret.call_count == 2


def test_workspace_egress_must_match_site():
    selector = {"matchLabels": {w.APP: w.NAME}}
    portal = {
        "namespaceSelector": {"matchLabels": {"kubernetes.io/metadata.name": "portal"}},
        "podSelector": {"matchLabels": {w.APP: "portal-backend"}},
    }
    baseline = [
        {
            "metadata": {"name": w.NAME},
            "spec": {
                "podSelector": selector,
                "policyTypes": ["Ingress", "Egress"],
                "ingress": [{"from": [portal], "ports": [{"port": 8080, "protocol": "TCP"}]}],
            },
        },
        {
            "metadata": {"name": "allow-same-namespace-ingress"},
            "spec": {
                "podSelector": {
                    "matchExpressions": [{"key": w.APP, "operator": "NotIn", "values": [w.NAME]}]
                }
            },
        },
    ]
    grant = [{"to": [{"ipBlock": {"cidr": "10.1.2.3/32"}}], "ports": [{"protocol": "TCP", "port": 443}]}]
    policy = {
        "metadata": {"name": "workspace-egress"},
        "spec": {"podSelector": selector, "policyTypes": ["Egress"], "egress": grant},
    }
    w.check_policies(baseline)
    deny = {"podSelector": {}, "policyTypes": ["Ingress", "Egress"]}
    outbound = {
        "podSelector": baseline[1]["spec"]["podSelector"],
        "policyTypes": ["Egress"],
        "egress": grant,
    }
    for name, spec, unsafe in [
        ("default-deny", deny, dict(deny, egress=[{}])),
        ("default-deny", deny, dict(deny, ingress=[{}])),
        ("service-egress", outbound, dict(outbound, podSelector={})),
    ]:
        with pytest.raises(HTTPException):
            w.check_policies([*baseline, {"metadata": {"name": name}, "spec": unsafe}])
    baseline.extend(
        [
            {"metadata": {"name": "default-deny"}, "spec": deny},
            {"metadata": {"name": "service-egress"}, "spec": outbound},
        ]
    )
    w.check_policies(baseline)
    # Both service selectors share this object in the fixture.
    expressions = outbound["podSelector"]["matchExpressions"]
    expressions.append({"key": "platform.ai-platform.io/pipeline", "operator": "DoesNotExist"})
    w.check_policies(baseline)
    expressions.pop()
    local = [*grant, w.SERVICE_EGRESS]
    egress = {"metadata": policy["metadata"], "spec": dict(policy["spec"], egress=local)}
    ingress = {"metadata": {"name": "workspace-service-ingress"}, "spec": w.SERVICE_INGRESS}
    w.check_policies([*baseline, ingress, egress], local)
    with pytest.raises(HTTPException):
        w.check_policies([*baseline, egress], local)
    with pytest.raises(HTTPException):
        w.check_policies(
            [*baseline, dict(ingress, spec=dict(w.SERVICE_INGRESS, podSelector={})), egress], local
        )
    w.check_policies([*baseline, policy], grant)
    with pytest.raises(HTTPException):
        w.check_policies(baseline, grant)
    with pytest.raises(HTTPException):
        w.check_policies([*baseline, policy])
    policy["spec"]["egress"] = [{}]
    with pytest.raises(HTTPException):
        w.check_policies([*baseline, policy], grant)


def test_preview_port_bound_to_ticket(portal):
    client, manager, auth = portal
    url = f"{BASE}/ws-{uuid4()}/access/open"
    headers = {"Origin": ORIGIN}
    for bad in ("0", "65536", "8080", "8000/../", "//example.org"):
        assert client.post(url, params={"port": bad}, headers=headers).status_code == 422
    assert client.post(url + "?port=8000").status_code == 403
    launch = client.post(url + "?port=8000", headers=headers).json()
    data = {"ticket": launch["ticket"], "port": "9000"}
    response = client.post(launch["url"], data=data, headers=headers, follow_redirects=False)
    assert response.status_code == 303
    assert response.headers["location"] == "/proxy/8000/"
    assert client.post(launch["url"], data=data, headers=headers).status_code == 403
    for bad in (
        "//outside",
        "/../admin",
        "/a/./b",
        "/a/..",
        "/a//b",
        "/%2e%2e",
        "/a?key=x",
        "/a#b",
        "/a\\b",
        "https://outside",
    ):
        assert client.post(url, params={"port": 8000, "path": bad}, headers=headers).status_code == 422
    assert client.post(url + "?path=/docs", headers=headers).status_code == 422
    docs = client.post(url + "?port=8000&path=/api/docs/", headers=headers).json()
    response = client.post(
        docs["url"], data={"ticket": docs["ticket"]}, headers=headers, follow_redirects=False
    )
    assert response.headers["location"] == "/proxy/8000/api/docs/"
    manager.deployment.return_value.status.ready_replicas = 0
    assert client.post(url + "?port=8000", headers=headers).status_code == 409
    auth.memberships.roles.return_value = {PROJECT: "viewer"}
    assert client.post(url + "?port=8000", headers=headers).status_code == 403


def test_workspace_placement_is_scoped_and_preserves_pending_reason():
    core = Mock()
    selector = f"{w.APP}={w.NAME},{w.OWNER}=example"
    core.list_namespaced_pod.return_value.items = [
        w.client.V1Pod(
            metadata=w.client.V1ObjectMeta(name=name, labels={w.INSTANCE: instance}),
            spec=w.client.V1PodSpec(containers=[w.client.V1Container(name="editor")], node_name=node),
            status=w.client.V1PodStatus(phase=phase, reason=reason),
        )
        for name, instance, node, phase, reason in [
            ("a-1", "a", "node-2", "Running", None),
            ("b-1", "b", None, "Pending", "Unschedulable"),
            ("a-0", "a", "node-1", "Succeeded", None),
        ]
    ]
    core.list_namespaced_pod.return_value.items[1].status.conditions = [
        w.client.V1PodCondition(
            type="PodScheduled",
            status="False",
            reason="Unschedulable",
            message="0/3 nodes are available: 1 Insufficient memory, 2 Insufficient cpu. other-tenant",
        )
    ]
    from datetime import UTC, datetime

    started = datetime(2026, 1, 1, tzinfo=UTC)
    core.list_namespaced_pod.return_value.items[1].metadata.creation_timestamp = started
    core.list_namespaced_pod.return_value.items[0].status.start_time = started
    core.list_node.return_value = w.client.V1NodeList(metadata=w.client.V1ListMeta(), items=[])
    result = w.placements(core, PROJECT, selector)
    assert result["a"][0].pop("started_at") == started.isoformat()
    assert result["b"][0]["delayed"]
    assert result["b"][0]["causes"] == ["cpu", "memory"]
    assert "other-tenant" not in json.dumps(result)
    assert core.list_namespaced_pod.call_args.kwargs["label_selector"] == selector
    assert result["a"] == [{"name": "a-1", "node_name": "node-2", "phase": "Running", "reason": None}]
    assert result["b"][0]["reason"] == "Unschedulable"
    core.list_node.return_value.items = [
        w.client.V1Node(
            metadata=w.client.V1ObjectMeta(
                name="node-2", labels={"platform.ai-platform.io/asset-id": "sample-node-02"}
            )
        )
    ]
    assignment = w.placements(core, PROJECT, selector)["a"][0]
    assert assignment["node_name"] == "node-2"
    assert assignment["node_asset_id"] == "sample-node-02"


def test_capacity_is_scoped_and_advisory(portal, monkeypatch):
    client, _, auth = portal
    fit = AsyncMock(return_value=None)
    monkeypatch.setattr(workspaces, "workspace_fit", fit)
    path = BASE + "/capacity?cpu=500&memory=1024"
    assert client.get(path + "&gpu=17").status_code == 422
    assert client.get(path + "&gpu=2").json() == {"fits": None}
    assert fit.await_args.args[-1] == 2
    assert client.get(BASE + "/capacity?cpu=1&memory=100").status_code == 422
    auth.memberships.roles.return_value = {PROJECT: "viewer"}
    assert client.get(path).status_code == 403
    fit.assert_awaited_once()


def test_fit_never_combines_nodes(monkeypatch):
    from app.core.schemas import ComputeResources, InfrastructureNode
    from app.services import allocation

    def resources(cpu, mib):
        return ComputeResources(cpu_cores=cpu, memory_bytes=mib * 2**20)

    nodes = [
        InfrastructureNode(
            architecture="amd64", name="a", ready=True, cordoned=False, allocatable=resources(4, 2048)
        ),
        InfrastructureNode(
            architecture="amd64", name="b", ready=True, cordoned=False, allocatable=resources(2, 8192)
        ),
    ]
    used = {"a": resources(1, 1024), "b": resources(1, 4096)}
    settings = SimpleNamespace(
        infrastructure_enabled=True, prometheus_url="url", workspace_architecture="amd64"
    )
    monkeypatch.setattr(allocation, "read_capacity", AsyncMock(return_value=SimpleNamespace(nodes=nodes)))
    monkeypatch.setattr(allocation.infrastructure, "scheduled_requests", AsyncMock(return_value=used))
    assert run(allocation.workspace_fit, settings, 2000, 4096) is False
    assert run(allocation.workspace_fit, settings, 1000, 4096) is True
    nodes[0].allocatable.gpu = 2
    assert run(allocation.workspace_fit, settings, 1000, 4096, 1) is False
    nodes[1].allocatable.gpu = 1
    assert run(allocation.workspace_fit, settings, 1000, 4096, 1) is True
    used["b"].gpu = 1
    assert run(allocation.workspace_fit, settings, 1000, 4096, 1) is False
    nodes[1].blocked = True
    assert run(allocation.workspace_fit, settings, 1000, 4096) is False
    nodes[1].blocked = False
    nodes[1].architecture = "arm64"
    assert run(allocation.workspace_fit, settings, 1000, 4096) is False
    nodes[1].architecture = "amd64"
    nodes[1].cordoned = True
    assert run(allocation.workspace_fit, settings, 1000, 4096) is False
    nodes[1].cordoned = False
    del used["b"]
    assert run(allocation.workspace_fit, settings, 1000, 4096) is None


def test_storage_scope(portal):
    client, _, _ = portal
    assert client.get("/api/v1/infrastructure/storage").status_code == 403
    assert client.get("/api/v1/projects/project-other/storage-usage").status_code == 403
    assert client.get(f"/api/v1/projects/{PROJECT}/storage-usage").json() == {}


@pytest.mark.parametrize(
    "legacy",
    [
        {},
        {"starter": "git", "repository": "https://github.com/team/demo"},
        {"starter": "fastapi", "repository": "https://github.com/team/demo"},
    ],
)
def test_settings_only_patch_stopped_home(legacy):
    owner = w.identity("issuer", "alice")
    meta = w.claim_manifest(owner, w.Options(**OPTS, **legacy))["metadata"]
    home = SimpleNamespace(metadata=SimpleNamespace(**meta, uid="uid", resource_version="9"))
    api = Mock()
    ws = w.Workspaces(api, PROJECT, owner, {"python": IMAGE})
    ws.apps = Mock()
    edit = w.SettingsEdit(**{**OPTS, "memory": 2048}, version="9")
    ws.apps.read_namespaced_deployment.return_value.metadata.owner_references = [
        SimpleNamespace(uid="uid", kind="PersistentVolumeClaim")
    ]
    with pytest.raises(HTTPException):
        ws.configure(home, edit)
    ws.apps.read_namespaced_deployment.return_value = None
    for invalid in ({"version": "8"}, {"name": "other"}, {"home": 12}, {"image": "unknown"}):
        with pytest.raises(HTTPException):
            ws.configure(home, edit.model_copy(update=invalid))
    patch = api.patch_namespaced_persistent_volume_claim
    patch.assert_not_called()
    ws.configure(home, edit)
    name, namespace, changes = patch.call_args.args
    assert name == home.metadata.name and namespace == PROJECT + "-dev"
    assert changes[0] == {"op": "test", "path": "/metadata/resourceVersion", "value": "9"}
    assert changes[1]["path"] == "/metadata/annotations/platform.ai-platform.io~1workspace"
    assert len(changes) == 2 and json.loads(changes[1]["value"]) == {**OPTS, **legacy, "memory": 2048}
    api.delete_namespaced_persistent_volume_claim.assert_not_called()
    ws.apps.create_namespaced_deployment.assert_not_called()


def test_workspace_scoped_metrics(portal, monkeypatch):
    client, manager, auth = portal
    manager.ns = "team-dev"
    manager.running_pod.return_value = "ws-owned-abc"
    read = AsyncMock(return_value={"cpu_cores": {"value": 0.15}})
    monkeypatch.setattr(workspaces.prometheus, "read_usage", read)
    name = f"ws-{uuid4()}"
    path = f"{BASE}/{name}/usage"
    assert client.get(path).json()["cpu_cores"]["value"] == 0.15
    manager.running_pod.assert_called_once_with(name)
    read.assert_awaited_once()
    assert read.await_args.kwargs == {"pod": "ws-owned-abc"}
    for query in workspaces.prometheus.usage_queries("team-dev", pod="ws-owned-abc"):
        assert 'namespace="team-dev",pod="ws-owned-abc",container="editor"' in query
    manager.running_pod.return_value = None
    assert client.get(path).json() is None
    auth.memberships.roles.return_value = {PROJECT: "viewer"}
    assert client.get(path).status_code == 403
    read.assert_awaited_once()


def test_new_workspace_rejects_legacy_git_fields(portal):
    client, manager, _ = portal
    for data in ({"starter": "git"}, {"starter": "fastapi", "repository": "https://github.com/org/demo"}):
        assert client.post(BASE, json={**OPTS, **data}, headers={"Origin": ORIGIN}).status_code == 422
    manager.create.assert_not_called()


def test_running_pod_requires_owned_home_and_single_running_pod():
    owner = w.identity("issuer", "alice")
    meta = w.claim_manifest(owner, w.Options(**OPTS))["metadata"]
    core = Mock()
    home = core.read_namespaced_persistent_volume_claim.return_value
    home.metadata = SimpleNamespace(**meta, uid="uid", deletion_timestamp=None)
    home.spec.storage_class_name = "nfs-workspace"
    ws = w.Workspaces(core, PROJECT, owner, {"python": IMAGE})
    ws.apps = Mock()
    ws.apps.read_namespaced_deployment.return_value.metadata.owner_references = [
        SimpleNamespace(uid="uid", kind="PersistentVolumeClaim")
    ]
    pod = SimpleNamespace(
        metadata=SimpleNamespace(name="owned", deletion_timestamp=None),
        status=SimpleNamespace(phase="Running"),
    )
    core.list_namespaced_pod.return_value.items = [pod]
    name = meta["name"]
    assert ws.running_pod(name) == "owned"
    assert (
        core.list_namespaced_pod.call_args.kwargs["label_selector"]
        == f"{w.APP}={w.NAME},{w.OWNER}={owner},{w.INSTANCE}={name}"
    )
    core.list_namespaced_pod.return_value.items = [pod, pod]
    assert ws.running_pod(name) is None
    ws.owner = w.identity("issuer", "bob")
    with pytest.raises(HTTPException) as error:
        ws.running_pod(name)
    assert error.value.status_code == 404
