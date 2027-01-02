from contextlib import asynccontextmanager, nullcontext
from types import SimpleNamespace as NS
from unittest.mock import AsyncMock, Mock

import pytest
import yaml
from anyio import run
from fastapi import HTTPException

from app.api import service_settings as settings
from app.api import services
from app.services import releases

KEY = "project-lab"
APP = KEY + "-sample-prod"
URL = "https://git.test/team/repo"
SPEC = services.Service(
    name="sample",
    cpu=100,
    memory=128,
    replicas=1,
    port=8000,
    digest="sha256:" + "a" * 64,
    repository="registry.test/lab/sample",
)
PATH = "apps/project-lab/sample/overlays/production/kustomization.yaml"
REG = services.MANAGED + "/" + APP + ".yaml"
PROD = services.manifests(KEY, "prod", SPEC, URL)
DEV = services.manifests(KEY, "dev", SPEC, URL)


def test_development_access_compatibility():
    path = PATH.replace("production", "development")
    legacy = services.manifests(KEY, "dev", SPEC, URL, workspace_access=False)
    assert legacy[path] != DEV[path]
    for files in (legacy, DEV):
        assert settings.original(files, KEY, "dev", "sample", path, URL) == SPEC
    assert (
        legacy["apps/project-lab/sample/base/deployment.yaml"]
        == PROD["apps/project-lab/sample/base/deployment.yaml"]
    )


def test_files():
    legacy = services.manifests(KEY, "prod", SPEC, URL, spread=False)
    assert settings.original(legacy, KEY, "prod", "sample", PATH, URL) == SPEC
    assert settings.original(PROD, KEY, "prod", "sample", PATH, URL) == SPEC
    for key in PROD:
        with pytest.raises(HTTPException):
            settings.original(PROD | {key: PROD[key] + "# manual\n"}, KEY, "prod", "sample", PATH, URL)
    assert set(settings.removal(PROD, KEY, "prod", "sample", PATH)) == set(PROD)
    assert set(settings.removal(PROD | DEV, KEY, "prod", "sample", PATH)) == {PATH, REG}
    with pytest.raises(HTTPException):
        settings.removal(
            PROD | {"apps/project-lab/sample/extra.yaml": "manual"}, KEY, "prod", "sample", PATH
        )
    devpath = PATH.replace("production", "development")
    assert set(settings.removal(DEV, KEY, "dev", "sample", devpath)) == set(DEV)
    other = services.manifests(KEY, "dev", SPEC.model_copy(update={"name": "other"}), URL)
    removed = settings.removal(DEV | other, KEY, "dev", "sample", devpath)
    assert not set(removed).intersection(other)


def test_live_guards(monkeypatch):
    parent = {
        "spec": {
            "source": {"repoURL": URL, "path": services.MANAGED, "targetRevision": "main"},
            "project": "project-policies",
            "syncPolicy": {"automated": {"prune": True, "allowEmpty": True}},
        },
        "metadata": {},
        "status": {"sync": {"status": "Synced"}},
    }
    app = yaml.safe_load(PROD[REG])
    app["metadata"]["uid"] = "uid"
    app["metadata"]["annotations"]["argocd.argoproj.io/tracking-id"] = (
        "services:argoproj.io/Application:argocd/" + APP
    )
    api = Mock()
    api.get_namespaced_custom_object.side_effect = lambda *args, **kw: (
        parent if args[4] == "services" else app
    )
    monkeypatch.setattr(settings, "_core_api", lambda *_: nullcontext(api))
    monkeypatch.setattr(settings.client, "CustomObjectsApi", lambda _: api)
    monkeypatch.setattr(settings, "current_quota", lambda *_: None)
    args = (
        NS(kubernetes_mode="test", kubeconfig=None, gitops_web_url=URL),
        APP,
        "uid",
        KEY,
        "prod",
        "sample",
    )
    assert settings.inspect_live(*args)[0]
    parent["spec"]["syncPolicy"]["automated"]["prune"] = False
    assert not settings.inspect_live(*args)[0]
    app["status"] = {"resources": [{"kind": "Secret", "name": "other"}]}
    with pytest.raises(HTTPException):
        settings.inspect_live(*args)
    del app["status"]
    app["metadata"]["finalizers"] = []
    with pytest.raises(HTTPException):
        settings.inspect_live(*args)


def test_manage(monkeypatch):
    monkeypatch.setattr(services.registry, "verify", AsyncMock())
    ctx = NS(
        settings=NS(
            gitops_repository="repo",
            gitops_write_token="token",
            gitops_web_url=URL,
            gitops_provider="github",
            projects_file="projects",
        ),
        definitions=lambda: {KEY: NS(production=True)},
        auth=NS(issuer="test", memberships=NS(pool=NS(connection=lambda: nullcontext(AsyncMock())))),
    )
    user = NS(id="owner", name="tester", admin=False, roles={KEY: "owner"}, can_read=lambda _: True)
    git = Mock()
    head = "a" * 40
    git.read = AsyncMock(return_value=(head, PROD))
    git.tree_files = AsyncMock(return_value=PROD)
    git.write = AsyncMock(return_value={"commit": "b" * 40})

    @asynccontextmanager
    async def writer(*args):
        yield git

    monkeypatch.setattr(settings.gitops, "writer", writer)
    monkeypatch.setattr(releases, "guard", AsyncMock())
    monkeypatch.setattr(releases, "sync", AsyncMock())
    row = dict(managed=True, busy=False, health="Healthy", sync="Synced", revision=head)
    monkeypatch.setattr(releases, "snapshot", lambda *_: (APP, "uid", PATH, False, row))
    hard = {
        "requests.cpu": "1",
        "limits.cpu": "1",
        "requests.memory": "1Gi",
        "limits.memory": "1Gi",
        "pods": "5",
    }
    quota = NS(
        hard=hard,
        used={
            "pods": "4",
            "requests.cpu": "800m",
            "limits.cpu": "800m",
            "requests.memory": "512Mi",
            "limits.memory": "512Mi",
        },
    )
    enabled = False
    monkeypatch.setattr(settings, "inspect_live", lambda *_: (enabled, quota))

    def submit(action, **kw):
        return run(
            settings.manage,
            ctx,
            user,
            KEY,
            "prod",
            "sample",
            settings.Edit(action=action, uid="uid", head=head, **kw),
        )

    with pytest.raises(HTTPException):
        submit("delete", confirmation=APP)
    enabled = True
    with pytest.raises(HTTPException):
        submit("delete", confirmation="wrong")
    user.roles[KEY] = "developer"
    with pytest.raises(HTTPException):
        submit("delete", confirmation=APP)
    user.roles[KEY] = "owner"
    with pytest.raises(HTTPException):
        submit("configure", confirmation=APP, resources=dict(cpu=200, memory=192, replicas=2))
    row["managed"] = False
    with pytest.raises(HTTPException):
        submit("delete", confirmation=APP)
    row["managed"] = True
    with pytest.raises(HTTPException, match="headroom"):
        submit("configure", confirmation=APP, resources=dict(cpu=150, memory=192, replicas=2))
    quota.used.update({"pods": "3", "requests.cpu": "600m", "limits.cpu": "600m"})
    git.write.assert_not_called()
    resources = dict(cpu=100, memory=128, replicas=1)
    with pytest.raises(HTTPException, match="configure service HTTPS"):
        submit("configure", confirmation=APP, exposure="public", resources=resources)
    store = Mock()
    monkeypatch.setattr(services.service_runtime, "store", store)
    data = {"variables": {"APP_ENV": "prod"}, "secrets": {"APP_TOKEN": "private-value"}}
    result = submit("configure", confirmation=APP, resources=resources, runtime=data)
    assert result["_before"] == {
        "before_cpu": SPEC.cpu,
        "before_memory": SPEC.memory,
        "before_replicas": SPEC.replicas,
        "before_exposure": SPEC.exposure,
    }
    assert "private-value" not in str(result) + str(git.write.call_args)
    assert store.call_args.args[1] == KEY + "-prod"
    env_files = PROD | git.write.call_args.args[1]
    git.read.return_value = (head, env_files)
    plan = run(settings.manage, ctx, user, KEY, "prod", "sample")
    assert plan["runtime"] == {"variables": {"APP_ENV": "prod"}, "secrets": {"APP_TOKEN": None}}
    removed = submit("configure", confirmation=APP, resources=resources, runtime={})
    assert removed["_runtime"]["retired_keys"] == list(store.call_args_list[0].args[3])
    git.read.return_value = (head, PROD)
    ctx.settings.apps_domain = "apps.example.test"
    submit("configure", confirmation=APP, exposure="public", resources=resources)
    changed = git.write.call_args.args[1]
    assert set(changed) == {PATH}
    assert settings.original(PROD | changed, KEY, "prod", "sample", PATH, URL).exposure == "public"
    submit("configure", confirmation=APP, resources=dict(cpu=150, memory=192, replicas=2))
    updated = git.write.call_args.args[1]
    assert set(updated) == {PATH}
    assert settings.original(PROD | updated, KEY, "prod", "sample", PATH, URL) == SPEC.model_copy(
        update=dict(cpu=150, memory=192, replicas=2)
    )
    releases.sync.assert_awaited_with(ctx.settings, APP, KEY + "-prod-apps", "b" * 40)
    submit("delete", confirmation=APP)
    assert git.write.call_args.args[1] == dict.fromkeys(PROD)
