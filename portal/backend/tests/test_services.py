import base64
import json
import shutil
import subprocess
from contextlib import asynccontextmanager, nullcontext
from types import SimpleNamespace as NS
from unittest.mock import AsyncMock, Mock

import httpx
import pytest
import yaml
from anyio import run
from fastapi import HTTPException
from pydantic import ValidationError

from app.api import services
from app.catalog import adapter
from app.integrations import registry
from app.services import releases

REPO = "registry.test/lab/demo"
DIGEST = "sha256:" + "1" * 64
PROJECT = "project-lab"
SPEC = services.Service(
    name="demo", repository=REPO, digest=DIGEST, port=8000, cpu=100, memory=128, replicas=2
)


def test_registry_scope(monkeypatch):
    payload = json.dumps({"auths": {"registry.test": {"auth": "dTpw"}}})
    api = Mock()
    api.read_namespaced_secret.return_value = NS(
        metadata=NS(annotations={"platform.ai-platform.io/repository": "registry.test/lab/"}),
        data={".dockerconfigjson": base64.b64encode(payload.encode())},
    )
    monkeypatch.setattr(registry, "_core_api", lambda *_: nullcontext(api))
    s = NS(kubernetes_mode="demo", kubeconfig=None)
    assert registry.credentials(s, "project-lab-dev", REPO) == ("dTpw", "")
    for bad in (
        "registry.test/lab2/a",
        "registry.test/lab/../other",
        "evil.test/lab/demo",
        "registry.test/lab/demo:tag",
    ):
        with pytest.raises(HTTPException):
            registry.credentials(s, "project-lab-dev", bad)


def test_tags_and_confirmation(monkeypatch):
    realm = "registry.test"
    status = 200

    def handler(req):
        assert req.url.host == "registry.test"
        if req.url.path == "/token":
            assert req.url.params["scope"] == "repository:lab/demo:pull"
            return httpx.Response(200, json={"token": "pull"})
        if req.headers.get("authorization") != "Bearer pull":
            return httpx.Response(
                401,
                headers={
                    "www-authenticate": f'Bearer realm="https://{realm}/token",service="registry.test"'
                },
            )
        if req.method == "HEAD":
            return httpx.Response(status, headers={"docker-content-digest": DIGEST})
        return httpx.Response(200, json={"tags": ["v1", "stable"]})

    old = httpx.AsyncClient
    monkeypatch.setattr(registry, "credentials", lambda *_: ("dTpw", ""))
    monkeypatch.setattr(
        httpx, "AsyncClient", lambda **kw: old(transport=httpx.MockTransport(handler), **kw)
    )
    args = (None, "project-lab-prod", REPO)
    result = run(registry.versions, *args, "")
    assert result["items"] == [{"tags": ["v1", "stable"], "digest": DIGEST}]
    with pytest.raises(HTTPException) as exc:
        run(registry.verify, *args, "v1", "sha256:" + "2" * 64)
    assert exc.value.status_code == 409
    run(registry.verify, *args, None, DIGEST)
    for status in (403, 404):
        with pytest.raises(HTTPException) as error:
            run(registry.verify, *args, None, DIGEST)
        assert error.value.status_code == status
    status = 200
    realm = "untrusted.test"
    with pytest.raises(HTTPException) as exc:
        run(registry.versions, *args, "")
    assert exc.value.status_code == 502


def test_service_quota():
    hard = {
        "requests.cpu": "1",
        "limits.cpu": "1",
        "requests.memory": "1Gi",
        "limits.memory": "1Gi",
        "pods": "5",
    }
    quota = NS(hard=hard, used=dict.fromkeys(hard, "0"))
    services.capacity(quota, SPEC)
    quota.used["limits.cpu"] = "900m"
    with pytest.raises(HTTPException):
        services.capacity(quota, SPEC)
    for field, value in [("name", "../other"), ("port", 0), ("source", "https://admin:pass@git.test/repo")]:
        with pytest.raises(ValidationError):
            services.Service.model_validate(SPEC.model_dump() | {field: value})


@pytest.mark.parametrize("env", ["dev", "prod"])
def test_service_render(tmp_path, env):
    url = "https://git.test/team/gitops"
    entries, _ = services.service_runtime.prepare(
        "demo",
        services.service_runtime.Runtime(
            variables={"APP_ENV": env, "COUNT": "003"}, secrets={"APP_TOKEN": "mock-credential"}
        ),
        [],
    )
    files = services.manifests(PROJECT, env, SPEC, url, entries=entries)
    assert "mock-credential" not in str(files)
    for path, text in files.items():
        target = tmp_path / path
        target.parent.mkdir(exist_ok=True, parents=True)
        target.write_text(text)
    app = yaml.safe_load(files[f"{services.MANAGED}/project-lab-demo-{env}.yaml"])
    assert ("automated" in app["spec"]["syncPolicy"]) == (env == "dev")
    path = app["spec"]["source"]["path"]
    overlay = files[path + "/kustomization.yaml"]
    assert releases.local_layout(overlay, files["apps/project-lab/demo/base/kustomization.yaml"])
    assert releases.overlay(overlay, "project-lab-" + env, "demo") == (REPO, DIGEST)
    if shutil.which("kubectl"):
        docs = yaml.safe_load_all(subprocess.check_output(["kubectl", "kustomize", tmp_path / path]))
        objs = {doc["kind"]: doc for doc in docs}
        assert set(objs) == {"Deployment", "Service"}
        deployment = objs["Deployment"]["spec"]
        assert deployment["replicas"] == 2
        label = "platform.ai-platform.io/workspace-access"
        assert deployment["template"]["metadata"]["labels"].get(label) == ("http" if env == "dev" else None)
        assert label not in deployment["selector"]["matchLabels"]
        assert objs["Service"]["spec"]["selector"] == deployment["selector"]["matchLabels"]
        (spread,) = deployment["template"]["spec"]["topologySpreadConstraints"]
        assert spread["topologyKey"] == "kubernetes.io/hostname"
        assert spread["whenUnsatisfiable"] == "ScheduleAnyway"
        assert spread["maxSkew"] == 1
        assert spread["labelSelector"] == deployment["selector"]
        c = deployment["template"]["spec"]["containers"][0]
        if env == "prod":
            assert deployment["strategy"]["rollingUpdate"] == {"maxUnavailable": 0, "maxSurge": 1}
            assert c["readinessProbe"] == {"httpGet": {"path": "/", "port": "http"}, "periodSeconds": 5}
            assert c["lifecycle"]["preStop"]["sleep"]["seconds"] == 5
        else:
            assert deployment["strategy"]["rollingUpdate"]["maxSurge"] == 0
            assert "tcpSocket" in c["readinessProbe"]
        assert c["env"] == entries
        assert c["image"] == REPO + "@" + DIGEST
        assert c["resources"]["requests"] == {"cpu": "100m", "memory": "128Mi"}


def test_registration_conflicts(monkeypatch):
    capacity = dict(
        cpuRequestMillis=1000, cpuLimitMillis=1000, memoryRequestMiB=1024, memoryLimitMiB=1024, pods=5
    )
    projects = {
        PROJECT: dict(
            id=PROJECT,
            name="Lab",
            development=capacity,
            production=dict(**capacity, storageQuota=dict(claims=2, requestsGi=10)),
        )
    }
    files = {services.gitops.CATALOG: json.dumps(projects)}
    git = Mock()
    git.read = AsyncMock(side_effect=lambda paths: ("a" * 40, {p: files.get(p) for p in paths}))
    git.tree_files = AsyncMock(return_value=files)
    git.write = AsyncMock(return_value={"commit": "b" * 40})

    @asynccontextmanager
    async def writer(*_):
        yield git

    monkeypatch.setattr(services.gitops, "writer", writer)
    monkeypatch.setattr(services.releases, "guard", AsyncMock())
    monkeypatch.setattr(services, "check_cluster", lambda *_: False)
    monkeypatch.setattr(registry, "verify", AsyncMock())
    settings = NS(
        gitops_repository="team/repo",
        gitops_write_token="test",
        gitops_provider="github",
        projects_file="catalog",
        gitops_web_url="https://git.test/team/repo",
        argocd_url="test",
        argocd_token="test",
    )
    auth = NS(memberships=NS(pool=NS(connection=lambda: nullcontext(None))))
    ctx = NS(settings=settings, auth=auth, definitions=lambda: adapter.validate_python(projects))
    user = NS(admin=False, roles={PROJECT: "developer"}, id="actor", can_read=lambda _: True)

    def submit(env="dev", spec=SPEC):
        return run(services.register, ctx, user, PROJECT, env, spec)

    with pytest.raises(HTTPException) as exc:
        submit()
    assert exc.value.status_code == 403
    user.roles[PROJECT] = "owner"
    with pytest.raises(HTTPException) as exc:
        submit("prod")
    assert exc.value.status_code == 400
    registry.verify.side_effect = HTTPException(403, "denied")
    with pytest.raises(HTTPException, match="denied"):
        submit()
    git.write.assert_not_called()
    registry.verify.side_effect = None
    assert submit()["application"] == "project-lab-demo-dev"
    files.update(git.write.call_args.args[1])
    with pytest.raises(HTTPException) as exc:
        submit()
    assert exc.value.status_code == 409
    submit("prod", SPEC.model_copy(update={"confirmation": "project-lab-demo-prod"}))
    assert len(git.write.call_args.args[1]) == 2
    assert git.write.await_count == 2


def test_explicit_token_endpoint(monkeypatch):
    url = "https://git.example.org/jwt/auth"

    def handler(req):
        if str(req.url).startswith(url + "?"):
            assert req.headers["authorization"] == "Basic dTpw"
            return httpx.Response(200, json={"token": "pull"})
        assert req.url.host == "registry.test"
        return httpx.Response(401, headers={"www-authenticate": f'Bearer realm="{url}"'})

    old = httpx.AsyncClient
    monkeypatch.setattr(
        httpx, "AsyncClient", lambda **kw: old(transport=httpx.MockTransport(handler), **kw)
    )

    async def connect(realm):
        async with registry.client_for(REPO, "dTpw", realm) as client:
            assert client.headers["authorization"] == "Bearer pull"

    run(connect, url)
    for realm in ["", url + "/other"]:
        with pytest.raises(HTTPException) as exc:
            run(connect, realm)
        assert exc.value.status_code == 502


def test_repository_catalog(monkeypatch):
    scope = REPO
    status = 200
    names = ["other/private", "lab/../bad", "lab2/api", "lab/demo"]
    monkeypatch.setattr(registry, "_access", lambda *_: (scope, "dTpw", ""))
    calls = []

    def handler(req):
        calls.append(req)
        assert req.url.host == "registry.test"
        if req.url.path == "/token":
            assert req.url.params["scope"] == "registry:catalog:*"
            return httpx.Response(200, json={"token": "catalog"})
        assert req.url.path == "/v2/_catalog"
        if "authorization" not in req.headers:
            return httpx.Response(
                401, headers={"www-authenticate": 'Bearer realm="https://registry.test/token"'}
            )
        assert req.headers["authorization"] == "Bearer catalog"
        return httpx.Response(
            status, json={"repositories": names}, headers={"link": '<https://other.test/leak>; rel="next"'}
        )

    old = httpx.AsyncClient
    monkeypatch.setattr(
        httpx, "AsyncClient", lambda **kw: old(transport=httpx.MockTransport(handler), **kw)
    )
    args = (None, "project-lab-dev")
    assert run(registry.repositories, *args)["items"] == [REPO]
    assert not calls
    scope = "registry.test/lab/"
    page = run(registry.repositories, *args)
    assert page == {"scope": scope, "available": True, "items": [REPO], "next": REPO}
    assert calls[-1].url.params["last"] == "lab/"
    names[:] = ["lab/second", "other/private"]
    page = run(registry.repositories, *args, REPO)
    assert page["items"] == [scope + "second"] and page["next"] is None
    assert calls[-1].url.params["last"] == "lab/demo"
    with pytest.raises(HTTPException) as error:
        run(registry.repositories, *args, "registry.test/lab2/private")
    assert error.value.status_code == 422
    for status in [403, 404, 500]:
        assert run(registry.repositories, *args) == {
            "scope": scope,
            "available": False,
            "items": [],
            "next": None,
        }
