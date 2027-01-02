import re
from types import SimpleNamespace as NS
from unittest.mock import AsyncMock

import pytest
from anyio import run
from fastapi import APIRouter, FastAPI, Response
from fastapi.testclient import TestClient
from test_services import PROJECT, SPEC

from app.api import service_access as access
from app.api import service_settings, services
from app.core.auth import ExpiringStore, Principal

ORIGIN = "https://portal.example.test"
DOMAIN = "apps.example.test"
APP = "project-lab-demo-dev"
URL = f"https://{APP}.{DOMAIN}"


@pytest.mark.parametrize("env", ["dev", "prod"])
@pytest.mark.parametrize("mode", ["internal", "authenticated", "public"])
def test_environment_only(tmp_path, env, mode):
    import shutil
    import subprocess

    import yaml

    repo = "https://git.test/example/apps"
    spec = SPEC.model_copy(update={"exposure": mode})
    files = services.manifests(PROJECT, env, spec, repo)
    path = next(key for key in files if "/overlays/" in key)
    assert service_settings.original(files, PROJECT, env, SPEC.name, path, repo) == spec
    assert {k for k in files if files[k] != services.manifests(PROJECT, env, SPEC, repo)[k]} == (
        set() if mode == "internal" else {path}
    )
    if shutil.which("kubectl"):
        for key, text in files.items():
            f = tmp_path / key
            f.parent.mkdir(exist_ok=True, parents=True)
            f.write_text(text)
        resources = yaml.safe_load_all(
            subprocess.check_output(["kubectl", "kustomize", (tmp_path / path).parent])
        )
        dep = next(obj for obj in resources if obj["kind"] == "Deployment")
        assert dep["spec"]["template"]["metadata"]["labels"].get(access.d.ACCESS, "internal") == mode
        assert access.d.ACCESS not in dep["spec"]["selector"]["matchLabels"]


@pytest.fixture
def gateway(monkeypatch):
    app = FastAPI()
    public = APIRouter()
    auth = NS(
        redis=None,
        activity=AsyncMock(return_value=True),
        origin=ORIGIN,
        client=True,
        session_cookie="session",
        sessions=ExpiringStore(100, 10),
        memberships=NS(roles=AsyncMock(return_value={PROJECT: "viewer"})),
    )
    user = Principal(id="member", name="Member", admin=False, projects=[PROJECT])
    auth.user = AsyncMock(return_value=user)
    ctx = NS(settings=NS(apps_domain=DOMAIN), auth=auth)
    routes = {
        APP: dict(
            mode="authenticated", address="demo.project-lab-dev.svc:8000", project=PROJECT, uid="one"
        ),
        APP + "-public": dict(
            mode="public", address="other.project-lab-dev.svc:8000", project=PROJECT, uid="two"
        ),
    }
    monkeypatch.setattr(access, "routes", lambda _: routes)
    monkeypatch.setattr(access, "RedisStore", lambda *args: ExpiringStore(100, 10))
    forward = AsyncMock(return_value=Response("ok"))
    monkeypatch.setattr(access, "forward_http", forward)
    access.install(app, public, ctx)
    app.include_router(public, prefix="/api/v1")
    client = TestClient(app, base_url=ORIGIN, follow_redirects=False)
    client.cookies.set("session", run(auth.sessions.add, user), domain="portal.example.test")
    return client, auth, forward, routes


def test_short_hosts(gateway):
    client, _, _, routes = gateway
    routes["project-lab-demo-prod"] = dict(routes[APP], mode="public", uid="prod")
    short = f"https://lab-demo.dev.{DOMAIN}"
    login = client.get(short, headers={"accept": "text/html"})
    assert login.status_code == 303
    assert login.headers["location"].endswith("/service-login/lab-demo.dev")
    assert short in client.get(login.headers["location"]).text
    assert client.get(f"https://lab-demo.{DOMAIN}").text == "ok"
    assert client.get(f"https://lab-demo.extra.{DOMAIN}").status_code == 404
    assert access.d.service_host("project-project-lab-demo-dev-prod") == "project-project-lab-demo-dev-prod"


def test_authorized_host_and_revocation(gateway):
    client, auth, forward, routes = gateway
    assert client.get(URL).status_code == 401
    login = client.get(URL, headers={"accept": "text/html"})
    assert login.status_code == 303
    page = client.get(login.headers["location"])
    assert page.status_code == 200
    ticket = re.search('value="([^"]+)"', page.text)[1]
    post = URL + "/_portal/session"
    assert client.post(post, data={"ticket": ticket}).status_code == 403
    headers = {"origin": ORIGIN}
    response = client.post(post, headers=headers, data={"ticket": ticket})
    assert response.status_code == 303 and "HttpOnly" in response.headers["set-cookie"]
    assert client.post(post, headers=headers, data={"ticket": ticket}).status_code == 403
    assert client.get(URL + "/hello?q=1").text == "ok"
    assert forward.await_args.args[1] == "demo.project-lab-dev.svc:8000/hello?q=1"
    assert "cookie" not in forward.await_args.args[2]
    assert client.post(URL, headers={"origin": ORIGIN}).status_code == 401
    auth.activity.assert_not_awaited()
    assert client.post(URL + "/_portal/activity", headers={"origin": ORIGIN}).status_code == 403
    assert client.post(URL + "/_portal/activity", headers={"origin": URL}).status_code == 204
    auth.activity.assert_awaited_once()
    auth.memberships.roles.return_value = {}
    assert client.post(URL + "/_portal/activity", headers={"origin": URL}).status_code == 403
    auth.activity.assert_awaited_once()
    assert client.get(URL).status_code == 401
    auth.memberships.roles.return_value = {PROJECT: "viewer"}
    routes[APP]["uid"] = "replacement"
    assert client.get(URL).status_code == 401
    assert forward.await_count == 1


def test_public_unknown_and_login(gateway):
    client, auth, forward, _ = gateway
    assert client.get("https://unknown." + DOMAIN + "/api/v1/health").status_code == 404
    auth.user.return_value = None
    assert (
        client.get("/api/v1/service-login/" + APP).headers["location"]
        == "/api/v1/auth/login?service=" + APP
    )
    public = f"https://{APP}-public.{DOMAIN}"
    assert (
        client.get(public, headers={"Cookie": "session=private", "X-Forwarded-Host": "evil.test"}).text
        == "ok"
    )
    assert "cookie" not in forward.await_args.args[2]
    assert "x-forwarded-host" not in forward.await_args.args[2]


def test_live_route_only_for_opted_in_managed_service(monkeypatch):
    from contextlib import nullcontext
    from unittest.mock import Mock

    import yaml

    repo = "https://git.example.test/ops"
    app = yaml.safe_load(services.manifests(PROJECT, "dev", SPEC, repo)[f"{services.MANAGED}/{APP}.yaml"])
    app["metadata"]["uid"] = "uid"
    settings = NS(kubernetes_mode="demo", kubeconfig=None, gitops_web_url=repo)
    ctx = NS(settings=settings, definitions=lambda: {PROJECT: NS(production=None)})
    api = Mock()
    monkeypatch.setattr(access, "_core_api", lambda *_: nullcontext(api))
    monkeypatch.setattr(access.d, "applications", lambda _: [app])
    key = "app.kubernetes.io/name"
    labels = {key: "demo"}
    template = NS(
        metadata=NS(labels=labels), spec=NS(containers=[NS(ports=[NS(name="http", protocol="TCP")])])
    )
    meta = NS(name="demo", deletion_timestamp=None)
    dep = NS(metadata=meta, spec=NS(template=template))
    svc = NS(
        metadata=meta,
        spec=NS(
            type="ClusterIP",
            cluster_ip="10.43.1.1",
            selector={key: "demo"},
            ports=[NS(name="http", target_port="http", protocol="TCP", port=8000)],
        ),
    )
    monkeypatch.setattr(
        access, "_pages", lambda method, ns: [svc] if method == api.list_namespaced_service else [dep]
    )
    assert access.routes(ctx) == {}
    labels[access.d.ACCESS] = "public"
    assert access.routes(ctx)[APP]["address"] == "demo.project-lab-dev.svc:8000"
    svc.spec.type = "ExternalName"
    assert access.routes(ctx) == {}
    svc.spec.type = "ClusterIP"
    app["metadata"]["annotations"] = {}
    assert access.routes(ctx) == {}
