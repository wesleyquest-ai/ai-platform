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
        gitops.storage_config.STORAGE: (
            "storage: {workspace: {storageClass: local-path}, database: {storageClass: local-path}}"
        ),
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
        gitops.renderer.DELETED: "[]\n",
        gitops.CATALOG: "{}\n",
        gitops.INDEX: "apiVersion: kustomize.config.k8s.io/v1beta1\nkind: Kustomization\nresources: []\n",
        "projects/templates/namespace.yaml": """
resources:
  - ../../base/namespace
patches:
  - patch: '[{"value": "__NAMESPACE__"}]'
""",
        "projects/templates/policies.yaml": """
namespace: __NAMESPACE__
resources:
  - ../../base/policies
  - ../../base/portal-reader
patches:
""",
        "projects/templates/application.yaml": """
apiVersion: argoproj.io/v1alpha1
kind: AppProject
metadata: {name: __NAMESPACE__-policies}
spec:
  namespaceResourceWhitelist: []
  sourceRepos: [https://github.com/example/gitops.git]
  destinations:
    - {server: https://kubernetes.default.svc, namespace: __NAMESPACE__}
---
metadata: {name: __NAMESPACE__-policies}
spec:
  destination: {server: https://kubernetes.default.svc, namespace: __NAMESPACE__}
  project: __NAMESPACE__-policies
  source:
    repoURL: https://github.com/example/gitops.git
    path: projects/__ID__/policies
    targetRevision: main
""",
    }


@pytest.mark.anyio
@pytest.mark.parametrize("nfs", [False, True])
@pytest.mark.parametrize("last", [False, True])
async def test_atomic_commit_and_purge(monkeypatch, nfs, last):
    files = fixture_files()
    if nfs:
        files[gitops.storage_config.STORAGE] = files[gitops.storage_config.STORAGE].replace(
            "local-path", "nfs-workspace", 1
        )
        files[gitops.storage_config.NFS] = yaml.safe_dump(
            dict(
                server="192.0.2.1",
                rootPath="/test",
                mount="/",
                minFreeGi=20,
                projects="auto",
                backend="managed-nfs",
                projectGi=5,
                sharedGi=5,
            )
        )
    original = files.copy()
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

    async def save(action, previous=None, new=None, step=None):
        change = catalog.Change(
            action=action,
            id=project.id,
            previous=previous,
            project=new,
            confirmation=project.id if action == "purge" else None,
        )
        return await gitops.commit(
            change,
            catalog.adapter.validate_json(files[gitops.CATALOG]),
            "example/gitops",
            SecretStr("fake"),
            "tester",
            step=step,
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
    files[gitops.RENDERER] = "unsupported"
    with pytest.raises(HTTPException) as mismatch:
        await save("create", new=project)
    assert mismatch.value.status_code == 409
    assert not requests
    files[gitops.RENDERER] = gitops.renderer.FORMAT_VERSION + "\n"
    rejected = True
    with pytest.raises(HTTPException) as error:
        await save("create", new=project)
    assert error.value.status_code == 409
    assert files == original
    rejected = False
    await save("create", new=project)
    assert len(requests[-1]["fileChanges"]["additions"]) == (8 if nfs else 6)
    assert yaml.safe_load(files[gitops.INDEX])["resources"] == ["project-c/namespace"]
    changed = project.model_copy(update={"name": "Updated", "description": "예측 모델 개발"})
    await save("update", project, changed)
    assert json.loads(files[gitops.CATALOG])["project-c"]["description"] == "예측 모델 개발"
    assert len(requests[-1]["fileChanges"]["additions"]) == 2
    other = project.model_copy(update={"id": "project-a"})
    if not last:
        files[gitops.CATALOG] = gitops.renderer.catalog(
            {"project-a": other.model_dump(), "project-c": changed.model_dump()}
        )
        files[gitops.INDEX] = gitops.renderer.index(["project-a/namespace", "project-c/namespace"])
    with pytest.raises(HTTPException):
        await save("purge", changed, step="purge")
    files[gitops.PIPELINE_ACCESS] = json.dumps({"project-c": {"uid": "c"}, "project-b": {"uid": "b"}})
    for step in ("freeze", "release"):
        await save("purge", changed, step=step)
        await save("purge", changed, step=step)
    await save("purge", changed, step="purge")
    await save("purge", changed, step="purge")
    assert json.loads(files[gitops.PIPELINE_ACCESS]) == {"project-b": {"uid": "b"}}
    assert json.loads(files[gitops.CATALOG]) == ({} if last else {"project-a": other.model_dump()})
    assert json.loads(files[gitops.renderer.DELETED]) == ["project-c"]
    assert yaml.safe_load(files[gitops.INDEX])["resources"] == ([] if last else ["project-a/namespace"])
    assert not any("project-c" in path for path in files)
    with pytest.raises(HTTPException):
        await save("create", new=project)
    assert len(requests) == 6
    if last:
        project = other
        await save("create", new=other)
        assert json.loads(files[gitops.CATALOG]) == {"project-a": other.model_dump()}
        assert yaml.safe_load(files[gitops.INDEX])["resources"] == ["project-a/namespace"]
        assert json.loads(files[gitops.renderer.DELETED]) == ["project-c"]
        return
    zero = gitops.Reserve(cpuMillis=0, memoryMiB=0)
    change = gitops.ReserveChange(previous=zero, reserved=gitops.Reserve(cpuMillis=500, memoryMiB=512))

    async def reserve():
        await gitops.commit(
            change,
            {"project-a": other},
            "example/gitops",
            SecretStr("fake"),
            "tester",
            expected_reserve=zero,
        )

    await reserve()
    assert json.loads(files[gitops.POOL]) == change.reserved.model_dump()
    assert len(requests[-1]["fileChanges"]["additions"]) == 1
    with pytest.raises(HTTPException) as stale:
        await reserve()
    assert stale.value.status_code == 409
    assert len(requests) == 7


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
async def test_gitlab_project_targets_and_permissions(monkeypatch):
    url = "https://git.example.test:8443/platform/infra/gitops"
    files = fixture_files()
    project = catalog.Definition(
        id="project-c",
        name="Example",
        development=dict(
            cpuRequestMillis=500, cpuLimitMillis=1000, memoryRequestMiB=256, memoryLimitMiB=1024, pods=3
        ),
    )

    async def read(self, paths):
        assert self.url == url
        return "head", {path: files.get(path) for path in paths}

    async def write(self, head, updates, headline, body):
        application = updates[gitops.renderer.paths(project.id)["application"]]
        assert application.count(url + ".git") == 2
        assert head == "head" and "tester" in body
        return {"commit": "new"}

    monkeypatch.setattr(gitops.GitLab, "read", read)
    monkeypatch.setattr(gitops.GitLab, "write", write)

    async def save():
        return await gitops.commit(
            catalog.Change(action="create", id=project.id, project=project),
            {},
            "platform/infra/gitops",
            SecretStr("unused"),
            "tester",
            gitlab_url=url,
            expected_reserve=gitops.Reserve(cpuMillis=0, memoryMiB=0),
        )

    with pytest.raises(HTTPException) as mismatch:
        await save()
    assert mismatch.value.status_code == 409
    key = "projects/templates/application.yaml"
    files[key] = files[key].replace("https://github.com/example/gitops", url)
    assert await save() == {"commit": "new"}


def test_storage_quota_is_preserved_and_gitops_managed():
    data = {
        "id": "project-test",
        "name": "Test",
        "development": {
            "cpuRequestMillis": 500,
            "cpuLimitMillis": 1000,
            "memoryRequestMiB": 512,
            "memoryLimitMiB": 1024,
            "pods": 4,
        },
    }
    original = catalog.Definition(**data)
    assert original.model_dump() == data
    assert "requests.storage" not in gitops.hard_limits(original)
    for invalid in (
        None,
        {},
        {"claims": 1},
        {"claims": True, "requestsGi": 1},
        {"claims": 1, "requestsGi": 0},
    ):
        with pytest.raises(ValueError):
            catalog.Definition(**data, storageQuota=invalid)
    project = catalog.Definition(**data, storageQuota={"requestsGi": 40, "claims": 3})
    renamed = project.model_copy(update={"name": "Renamed"})
    change = catalog.Change(action="update", id=project.id, previous=project, project=renamed)
    change.validate_against({project.id: project})
    assert gitops.hard_limits(renamed)["requests.storage"] == "40Gi"
    assert gitops.hard_limits(renamed)["persistentvolumeclaims"] == "3"
    change.project = original
    with pytest.raises(HTTPException, match="Remove storage quotas"):
        change.validate_against({project.id: project})

    change.project = catalog.Definition(**data, storageQuota={"requestsGi": 60, "claims": 3})
    change.validate_against({project.id: project})
    change.project.storageQuota.claims = 10
    with pytest.raises(HTTPException, match="custom PVC counts"):
        change.validate_against({project.id: project})
    change.previous = original
    change.validate_against({project.id: original})
    change.project.storageQuota.claims = 11
    with pytest.raises(HTTPException, match="custom PVC counts"):
        change.validate_against({project.id: original})


def test_storage_sources():
    cfg = gitops.storage_config
    local = fixture_files()[cfg.STORAGE]
    selected = local.replace("local-path", "nfs-workspace", 1)
    assert cfg.project_profile(local, None, []) is None
    with pytest.raises(ValueError):
        cfg.project_profile(selected, None, [])
    settings = dict(
        server="192.0.2.2",
        rootPath="/srv/team",
        mount="/",
        minFreeGi=20,
        projects="auto",
        backend="managed-nfs",
        projectGi=5,
        sharedGi=8,
    )
    assert cfg.project_profile(selected, yaml.safe_dump(settings), []) == dict(
        server="192.0.2.2", shared="/srv/team/onprem/shared", projectGi=5, sharedGi=8, cleanup="managed"
    )
    for change in (dict(password="invalid"), dict(rootPath="/srv/../etc"), dict(projects=[])):
        with pytest.raises(ValueError):
            cfg.project_profile(selected, yaml.safe_dump(dict(settings, **change)), [])
    nas = dict(
        server="nas.test",
        backend="external-nfs",
        rootPath="/exports",
        projects="auto",
        exports={"workspaces": "/homes", "shared": "/public", "project-a": "/team"},
        projectGi=2,
        sharedGi=3,
    )
    result = cfg.project_profile(selected, yaml.safe_dump(nas), ["project-a"])
    assert result["exports"] == {"project-a": "/team"} and result["cleanup"] == "manual"
    with pytest.raises(ValueError):
        cfg.project_profile(selected, yaml.safe_dump(nas), ["project-b"])


@pytest.mark.anyio
@pytest.mark.parametrize("failure", ["recover", "read", "write"])
async def test_github_connect_timeout(monkeypatch, failure):
    calls = []
    files = fixture_files()

    async def fake(self, method, url, **kwargs):
        calls.append(method)
        if len(calls) == 1 or failure == "read" or (failure == "write" and method == "POST"):
            raise httpx.ConnectTimeout("private details")
        if url == "git/ref/heads/main":
            data = {"object": {"sha": "head"}}
        elif url == "git/commits/head":
            data = {"tree": {"sha": "root"}}
        elif url == "git/trees/root":
            data = {
                "truncated": False,
                "tree": [
                    {"path": p, "mode": "100644", "size": len(files[p]), "sha": p}
                    for p in (gitops.POOL, gitops.CATALOG)
                ],
            }
        elif method == "GET":
            data = {"content": base64.b64encode(files[url.removeprefix("git/blobs/")].encode()).decode()}
        else:
            data = {"data": {"createCommitOnBranch": {"commit": {"oid": "new", "url": "test"}}}}
        return httpx.Response(200, json=data, request=httpx.Request(method, "https://example.test"))

    monkeypatch.setattr(httpx.AsyncClient, "request", fake)
    zero = gitops.Reserve(cpuMillis=0, memoryMiB=0)
    operation = gitops.commit(
        gitops.ReserveChange(previous=zero, reserved=gitops.Reserve(cpuMillis=500, memoryMiB=512)),
        {},
        "example/gitops",
        SecretStr("fake"),
        "tester",
        expected_reserve=zero,
    )
    if failure == "recover":
        assert (await operation)["commit"] == "new"
    else:
        with pytest.raises(HTTPException) as error:
            await operation
        assert f"GitHub {failure} failed (ConnectTimeout)" in error.value.detail
        assert "private details" not in error.value.detail
        assert ("No commit submitted" in error.value.detail) == (failure == "read")
    assert calls == (["GET"] * 2 if failure == "read" else ["GET"] * 6 + ["POST"])


@pytest.mark.parametrize("existing", [True, False])
def test_production_render_and_protection(existing):
    from collections import defaultdict

    files = defaultdict(lambda: None, fixture_files())
    key = "project-lab"
    dev = dict(
        cpuRequestMillis=1000, cpuLimitMillis=1000, memoryRequestMiB=2048, memoryLimitMiB=2048, pods=5
    )
    bare = catalog.Definition(id=key, name="Lab", development=dev)
    full = catalog.Definition(
        **bare.model_dump(), production={**dev, "storageQuota": {"requestsGi": 30, "claims": 10}}
    )

    def save(previous, project):
        change = catalog.Change(
            action="update" if previous else "create", id=key, previous=previous, project=project
        )
        updates = gitops.render(change, {key: previous} if previous else {}, files, "example/gitops")
        files.update(updates)
        return updates

    if existing:
        save(None, bare)
    changes = save(bare if existing else None, full)
    if existing:
        assert not set(gitops.renderer.paths(key).values()).intersection(changes)
    assert yaml.safe_load(files[gitops.INDEX])["resources"] == [
        "project-lab/namespace",
        "project-lab/production-namespace",
    ]
    paths = gitops.renderer.production_paths(key)
    assert set(paths.values()) <= changes.keys()
    updated = full.model_copy(deep=True)
    updated.production.pods = 6
    assert set(save(full, updated)) == {
        paths["policies"],
        gitops.CATALOG,
        "projects/definitions/project-lab.yaml",
    }
    with pytest.raises(HTTPException, match="Decommission"):
        save(updated, bare)
    with pytest.raises(HTTPException, match="Decommission"):
        catalog.Change(action="purge", id=key, previous=updated, confirmation=key).validate_against(
            {key: updated}
        )


@pytest.mark.anyio
@pytest.mark.parametrize("scenario", ["confirmed", "other", "wrong-parent", "denied"])
async def test_write_response_lost_never_replays(scenario):
    calls = []

    def handle(req):
        calls.append(req.method)
        if req.method == "POST":
            body = json.loads(req.content)["variables"]["input"]["message"]["body"]
            assert body.endswith("\n\nPortal-Operation: abc")
            if scenario == "denied":
                return httpx.Response(403)
            raise httpx.ReadTimeout("sensitive")
        assert req.url.path.endswith("/commits/main")
        return httpx.Response(
            200,
            json={
                "sha": "new",
                "parents": [{"sha": "wrong" if scenario == "wrong-parent" else "head"}],
                "commit": {
                    "message": "add\n\nPortal-Operation: " + ("other" if scenario == "other" else "abc")
                },
            },
        )

    async with httpx.AsyncClient(
        base_url="https://example.test/", transport=httpx.MockTransport(handle)
    ) as client:
        with gitops.git_confirmation.operation("abc"):
            write = gitops.GitHub(client, "example/gitops").write("head", {"file": "data"}, "add", "actor")
            if scenario == "confirmed":
                assert (await write)["commit"] == "new"
            elif scenario == "denied":
                with pytest.raises(httpx.HTTPStatusError):
                    await write
            else:
                with pytest.raises(gitops.git_confirmation.Unconfirmed):
                    await write
    assert calls == (["POST"] if scenario == "denied" else ["POST", "GET"])


@pytest.mark.anyio
@pytest.mark.parametrize("code,attempts", [(503, 2), (403, 1)])
async def test_read_retry_budget(code, attempts):
    calls = []

    def respond(req):
        calls.append(req.method)
        return httpx.Response(code)

    async with httpx.AsyncClient(
        base_url="https://example.test/", transport=httpx.MockTransport(respond)
    ) as client:
        with pytest.raises(httpx.HTTPStatusError):
            await gitops.GitHub(client, "example/gitops").read([])
    assert calls == ["GET"] * attempts
