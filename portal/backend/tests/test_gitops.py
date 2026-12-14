import base64
import json

import httpx
import pytest
import yaml
from fastapi import HTTPException
from pydantic import SecretStr

from app import catalog
from app.integrations import gitops


@pytest.fixture
def anyio_backend():
    return "asyncio"


def fixture_files():
    return {
        gitops.RENDERER: gitops.renderer.FORMAT_VERSION + "\n",
        gitops.LIMIT_RANGE: """
kind: LimitRange
spec:
  limits:
    - type: Container
      defaultRequest: {cpu: 100m, memory: 128Mi}
      default: {cpu: 500m, memory: 512Mi}
""",
        gitops.POOL: '{"cpuMillis":0,"memoryMiB":0}\n',
        gitops.CATALOG: "{}\n",
        gitops.INDEX: "apiVersion: kustomize.config.k8s.io/v1beta1\nkind: Kustomization\nresources: []\n",
        "projects/templates/namespace.yaml": """
resources: [../../base/namespace]
patches:
  - patch: '[{"value": "__ID__"}]'
""",
        "projects/templates/policies.yaml": """
namespace: __ID__
resources: [../../base/policies, ../../base/portal-reader]
patches:
""",
        "projects/templates/application.yaml": """
metadata: {name: __ID__-policies}
spec:
  destinations:
    - {server: https://kubernetes.default.svc, namespace: __ID__}
---
metadata: {name: __ID__-policies}
spec:
  destination: {server: https://kubernetes.default.svc, namespace: __ID__}
  project: __ID__-policies
  source:
    repoURL: https://github.com/example/gitops.git
    path: projects/__ID__/policies
    targetRevision: main
""",
    }


@pytest.mark.anyio
async def test_atomic_commit_and_retirement(monkeypatch):
    files = fixture_files()
    requests = []
    rejected = False

    async def fake(client, method, url, **kwargs):
        if method == "GET":
            if url == "git/ref/heads/main":
                data = {"object": {"sha": "main-head"}}
            elif url == "git/commits/main-head":
                data = {"tree": {"sha": "tree"}}
            elif url == "git/trees/tree":
                data = {
                    "truncated": False,
                    "tree": [
                        {"path": path, "mode": "100644", "size": len(value), "sha": path}
                        for path, value in files.items()
                    ],
                }
            else:
                data = {
                    "content": base64.b64encode(files[url.removeprefix("git/blobs/")].encode()).decode()
                }
        else:
            assert url == "https://api.github.com/graphql"
            payload = kwargs["json"]["variables"]["input"]
            assert payload["expectedHeadOid"] == "main-head"
            assert payload["branch"] == {"repositoryNameWithOwner": "example/gitops", "branchName": "main"}
            assert "tester" in payload["message"]["body"]
            requests.append(payload)
            if rejected:
                data = {"errors": [{"message": "stale head"}]}
            else:
                changes = payload["fileChanges"]
                for item in changes["additions"]:
                    files[item["path"]] = base64.b64decode(item["contents"]).decode()
                for item in changes["deletions"]:
                    del files[item["path"]]
                data = {
                    "data": {
                        "createCommitOnBranch": {"commit": {"oid": "123", "url": "https://example.test"}}
                    }
                }
        return httpx.Response(200, json=data, request=httpx.Request(method, "https://example.test"))

    monkeypatch.setattr(httpx.AsyncClient, "request", fake)
    project = catalog.Definition(
        id="project-c",
        name="Example",
        development={
            "cpuRequestMillis": 500,
            "cpuLimitMillis": 1000,
            "memoryRequestMiB": 256,
            "memoryLimitMiB": 1024,
            "pods": 3,
        },
    )

    async def save(action, previous=None, new=None):
        change = catalog.Change(
            action=action,
            id=project.id,
            previous=previous,
            project=new,
            confirmation=project.id if action == "delete" else None,
        )
        return await gitops.commit(
            change,
            catalog.adapter.validate_json(files[gitops.CATALOG]),
            "example/gitops",
            SecretStr("fake"),
            "tester",
            expected_reserve=gitops.Reserve(cpuMillis=0, memoryMiB=0),
        )

    for field, value in (
        ("cpuRequestMillis", 99),
        ("cpuLimitMillis", 499),
        ("memoryRequestMiB", 127),
        ("memoryLimitMiB", 511),
    ):
        updated = project.development.model_copy(update={field: value})
        with pytest.raises(HTTPException) as invalid:
            await save("create", new=project.model_copy(update={"development": updated}))
        assert invalid.value.status_code == 422
    assert requests == []
    files[gitops.RENDERER] = "2"
    with pytest.raises(HTTPException) as mismatch:
        await save("create", new=project)
    assert mismatch.value.status_code == 409
    assert not requests
    files[gitops.RENDERER] = gitops.renderer.FORMAT_VERSION + "\n"
    rejected = True
    with pytest.raises(HTTPException) as error:
        await save("create", new=project)
    assert error.value.status_code == 409
    assert files == fixture_files()
    rejected = False
    await save("create", new=project)
    assert len(requests[-1]["fileChanges"]["additions"]) == 6
    assert yaml.safe_load(files[gitops.INDEX])["resources"] == ["project-c/namespace"]
    changed = project.model_copy(update={"name": "Updated"})
    await save("update", project, changed)
    assert len(requests[-1]["fileChanges"]["additions"]) == 2
    await save("delete", changed)
    assert json.loads(files[gitops.CATALOG]) == {}
    assert "projects/definitions/project-c.yaml" not in files
    assert "projects/retired/project-c.yaml" in files
    assert "pods: '0'" in files["projects/project-c/policies/kustomization.yaml"]
    with pytest.raises(HTTPException):
        await save("create", new=project)
    assert len(requests) == 4
    zero = gitops.Reserve(cpuMillis=0, memoryMiB=0)
    change = gitops.ReserveChange(previous=zero, reserved=gitops.Reserve(cpuMillis=500, memoryMiB=512))

    async def reserve():
        await gitops.commit(
            change, {}, "example/gitops", SecretStr("fake"), "tester", expected_reserve=zero
        )

    await reserve()
    assert json.loads(files[gitops.POOL]) == change.reserved.model_dump()
    assert len(requests[-1]["fileChanges"]["additions"]) == 1
    with pytest.raises(HTTPException) as stale:
        await reserve()
    assert stale.value.status_code == 409
    assert len(requests) == 5


@pytest.mark.anyio
async def test_defaults_preview_uses_gitops_main(monkeypatch):
    async def fake_get(client, url, *, params, headers):
        assert url == "https://api.github.com/repos/example/gitops/contents/" + gitops.LIMIT_RANGE
        assert params == {"ref": "main"}
        assert headers["Accept"] == "application/vnd.github.raw+json"
        return httpx.Response(
            200, text=fixture_files()[gitops.LIMIT_RANGE], request=httpx.Request("GET", url)
        )

    monkeypatch.setattr(httpx.AsyncClient, "get", fake_get)
    assert await gitops.read_defaults("example/gitops", SecretStr("fake")) == {
        "cpuRequestMillis": 100,
        "cpuLimitMillis": 500,
        "memoryRequestMiB": 128,
        "memoryLimitMiB": 512,
    }


@pytest.mark.parametrize("policy", [None, "invalid", "kind: LimitRange\nspec: {limits: []}"])
def test_missing_defaults_fail_closed(policy):
    from app.quota import container_defaults

    with pytest.raises(HTTPException) as error:
        container_defaults(policy)
    assert error.value.status_code == 503


def test_github_trusts_public_roots_with_custom_ca(monkeypatch, tmp_path):
    import ssl

    import certifi

    bundle = certifi.contents()
    first = bundle.split("-----END CERTIFICATE-----", 1)[0] + "-----END CERTIFICATE-----\n"
    ca = tmp_path / "platform.pem"
    ca.write_text(first)
    monkeypatch.setenv("SSL_CERT_FILE", str(ca))
    monkeypatch.setenv("SSL_CERT_DIR", str(tmp_path / "empty"))
    assert len(ssl.create_default_context().get_ca_certs()) == 1
    context = gitops.github_tls()
    assert context.verify_mode == ssl.CERT_REQUIRED and context.check_hostname
    assert len(context.get_ca_certs()) > 1


@pytest.mark.anyio
@pytest.mark.parametrize("status", [401, 403, 404, 500])
async def test_defaults_github_error_is_sanitized(monkeypatch, status, caplog):
    async def denied(client, url, **kwargs):
        return httpx.Response(status, text="private response", request=httpx.Request("GET", url))

    monkeypatch.setattr(httpx.AsyncClient, "get", denied)
    with pytest.raises(HTTPException) as caught:
        await gitops.read_defaults("example/gitops", SecretStr("private token"))
    assert str(status) in caught.value.detail
    assert "private" not in caught.value.detail + caplog.text
