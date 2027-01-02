import os
from contextlib import asynccontextmanager, nullcontext
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock
from uuid import uuid4

import httpx
import pytest
from anyio import run
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from app.api import releases as release_api
from app.api.dependencies import Context
from app.core.auth import Principal
from app.db import Memberships
from app.integrations import deployments
from app.services import releases

PROJECT = "project-lab"
APP = "project-lab-demo-api-prod"
HEAD = "a" * 40
FIRST = "sha256:" + "1" * 64
SECOND = "sha256:" + "2" * 64
FILE = f"""apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
namespace: project-lab-prod
resources: [../../base]
images:
- name: demo-api
  newName: registry.test/team/demo-api
  digest: {FIRST}
"""
PATH = "apps/project-lab/demo-api/overlays/production/kustomization.yaml"


BASE = "apps/project-lab/demo-api/base/"
BASE_YAML = "kind: Kustomization\nresources: [deployment.yaml, service.yaml]\n"


def test_shared_inputs_and_other_services():
    files = {
        path: ("100644", "oid")
        for path in (
            PATH,
            BASE + "service.yaml",
            "projects/base/policies/a.yaml",
            "apps/common/file",
            "apps/portal/overlays/main/projects.json",
        )
    }
    other = [
        "apps/portal/overlays/main/kustomization.yaml",
        "apps/project-lab/demo-api-2/base/deployment.yaml",
        "apps/project-other/demo-api/overlays/production/kustomization.yaml",
    ]
    assert releases.release_inputs(files | dict.fromkeys(other), "apps/project-lab/demo-api") == files
    assert releases.local_layout(FILE, BASE_YAML)
    assert not releases.local_layout(FILE + "components: [../../../external]", BASE_YAML)
    assert not releases.local_layout(FILE, BASE_YAML.replace("service.yaml", "../../shared"))
    assert not releases.local_layout(FILE, None)


def context():
    settings = SimpleNamespace(
        projects_file="catalog",
        gitops_repository="org/repo",
        gitops_write_token="test",
        gitops_provider="github",
        gitops_web_url="https://github.com/org/repo",
        kubernetes_mode="in-cluster",
        kubeconfig=None,
        argocd_url="https://argo.test",
        argocd_token="test",
    )
    principal = Principal(id="test", name="User", admin=False, projects=[PROJECT], roles={PROJECT: "owner"})
    ctx = Context(
        settings,
        SimpleNamespace(require_user=lambda: principal, memberships=Mock(), origin="https://portal.test"),
    )
    ctx.definitions = lambda: {PROJECT: SimpleNamespace(production=True)}
    return ctx, principal


@pytest.mark.parametrize(
    "role,admin,env,ok",
    [
        ("developer", False, "dev", True),
        ("developer", False, "prod", False),
        ("viewer", False, "prod", False),
        ("viewer", False, "dev", False),
        ("owner", False, "prod", True),
        ("owner", False, "dev", True),
        ("viewer", True, "prod", True),
    ],
)
def test_permissions(role, admin, env, ok):
    ctx, user = context()
    user.admin = admin
    user.roles[PROJECT] = role
    if ok:
        releases.authorize(ctx, user, PROJECT, env)
    else:
        with pytest.raises(HTTPException) as exc:
            releases.authorize(ctx, user, PROJECT, env)
        assert exc.value.status_code == 403


def test_route():
    ctx, user = context()
    api = FastAPI()
    api.include_router(release_api.router(ctx))
    url = "/projects/project-lab/releases/prod/demo-api"
    with TestClient(api) as client:
        payload = dict(action="deploy", current=FIRST, target=SECOND, head=HEAD, uid="uid")
        assert client.post(url, json=payload).status_code == 403
        assert client.post(url, json={**payload, "target": "latest"}).status_code == 422
        user.roles[PROJECT] = "developer"
        assert client.get(url).status_code == 403
        assert client.post(url, headers={"Origin": ctx.auth.origin}, json=payload).status_code == 403


def test_pinned_overlay():
    assert releases.overlay(FILE, PROJECT + "-prod", "demo-api") == ("registry.test/team/demo-api", FIRST)
    for bad in ["", FILE.replace("prod", "dev"), FILE.replace("digest:", "newTag:"), FILE + f"# {FIRST}"]:
        with pytest.raises(HTTPException):
            releases.overlay(bad, PROJECT + "-prod", "demo-api")


def test_registered_manual_only(monkeypatch):
    ctx, _ = context()
    app = {
        "metadata": {
            "name": APP,
            "uid": "uid",
            "labels": {
                "app.kubernetes.io/name": "demo-api",
                deployments.PREFIX + "environment": "prod",
                deployments.PREFIX + "project": PROJECT,
            },
        },
        "spec": {
            "source": {
                "repoURL": ctx.settings.gitops_web_url,
                "targetRevision": "main",
                "path": PATH.rsplit("/", 1)[0],
            },
            "destination": {"server": "https://kubernetes.default.svc", "namespace": PROJECT + "-prod"},
            "project": PROJECT + "-prod-apps",
        },
    }
    monkeypatch.setattr(deployments, "_core_api", lambda *_: nullcontext(None))
    monkeypatch.setattr(deployments, "applications", lambda _: [app])
    assert releases.snapshot(ctx.settings, PROJECT, "prod", "demo-api")[:4] == (APP, "uid", PATH, False)
    app["metadata"]["annotations"] = {deployments.PREFIX + "registered-by": "portal"}
    app["status"] = {"sync": {"status": "OutOfSync"}, "health": {"status": "Missing"}}
    assert releases.snapshot(ctx.settings, PROJECT, "prod", "demo-api")[-1]["initial"]
    app["operation"] = {"sync": {"revision": HEAD}}
    assert releases.snapshot(ctx.settings, PROJECT, "prod", "demo-api")[-1]["busy"]
    del app["operation"]
    for phase in ("Running", "Terminating", "Succeeded"):
        app["status"] = {"operationState": {"phase": phase}}
        assert releases.snapshot(ctx.settings, PROJECT, "prod", "demo-api")[-1]["busy"] == (
            phase != "Succeeded"
        )
    app["spec"]["syncPolicy"] = {"automated": {}}
    with pytest.raises(HTTPException):
        releases.snapshot(ctx.settings, PROJECT, "prod", "demo-api")


@pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="requires dedicated test PostgreSQL")
def test_manual_deploy_rollback_and_retry(monkeypatch):
    monkeypatch.setattr(releases.registry, "verify", AsyncMock())
    ctx, user = context()
    ctx.auth.issuer = str(uuid4())
    db = ctx.auth.memberships = Memberships(os.environ["TEST_DATABASE_URL"], ctx.auth.issuer)
    monkeypatch.setattr(releases, "production_capacity", Mock())
    state = dict(busy=False, sync="Synced", operation="Succeeded", health="Healthy", revision=HEAD)
    monkeypatch.setattr(releases, "snapshot", lambda *_: (APP, "uid", PATH, False, state))
    git = Mock()
    git.read = AsyncMock(return_value=(HEAD, {PATH: FILE}))
    git.write = AsyncMock(return_value={"commit": "b" * 40})

    @asynccontextmanager
    async def writer(*args):
        yield git

    monkeypatch.setattr(releases.gitops, "writer", writer)
    sync = AsyncMock()
    monkeypatch.setattr(releases, "sync", sync)

    async def exercise():
        await db.open()
        try:
            await db.login(user.id, user.name)
            async with db.pool.connection() as conn:
                await conn.execute(
                    "INSERT INTO project_members VALUES (%s,%s,%s,'owner')", (db.issuer, PROJECT, user.id)
                )

            async def submit(change=None):
                return await releases.release(ctx, user, PROJECT, "prod", "demo-api", change)

            state.update(initial=True, sync="OutOfSync", health="Missing")
            first = releases.Change(
                action="deploy", current=FIRST, target=FIRST, head=HEAD, uid="uid", confirmation=APP
            )
            assert (await submit())["initial"]
            assert (await submit(first))["submitted"]
            sync.assert_awaited_with(ctx.settings, APP, "project-lab-prod-apps", HEAD)
            git.write.assert_not_called()
            assert not (await submit())["initial"]
            state.update(initial=False, sync="Synced", health="Healthy")
            change = releases.Change(action="deploy", current=FIRST, target=SECOND, head=HEAD, uid="uid")
            with pytest.raises(HTTPException) as exc:
                await submit(change)
            assert exc.value.status_code == 400
            change.confirmation = APP
            async with db.pool.connection() as conn:
                await conn.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,0))", (PROJECT,))
                with pytest.raises(HTTPException) as exc:
                    await submit(change)
                assert exc.value.status_code == 409
            git.write.assert_not_called()
            assert (await submit(change))["submitted"]
            sync.assert_awaited_with(ctx.settings, APP, "project-lab-prod-apps", "b" * 40)
            assert git.write.call_args.args[1] == {PATH: FILE.replace(FIRST, SECOND)}
            git.read.return_value = ("b" * 40, {PATH: FILE.replace(FIRST, SECOND)})
            with pytest.raises(HTTPException) as exc:
                await submit(change)
            assert exc.value.status_code == 409
            state["revision"] = "b" * 40
            state["busy"] = True
            plan = await submit()
            assert plan["busy"] and not plan["retry"]
            history = plan["history"]
            assert history[0]["username"] == user.name and history[0]["previous_image"].endswith(FIRST)
            rollback = releases.Change(
                action="rollback", current=SECOND, target=FIRST, head="b" * 40, uid="uid", confirmation=APP
            )
            for action in ("deploy", "retry", "rollback"):
                with pytest.raises(HTTPException) as exc:
                    await submit(rollback.model_copy(update={"action": action}))
                assert exc.value.status_code == 409 and exc.value.detail == releases.BUSY
            assert git.write.await_count == 1
            state["busy"] = False
            assert not (await submit())["busy"]
            # The portal updated main after review and after Argo compared demo-api.
            old_tree = {
                path: ("100644", "oid")
                for path in (
                    PATH,
                    BASE + "kustomization.yaml",
                    BASE + "deployment.yaml",
                    BASE + "service.yaml",
                )
            }
            new_tree = old_tree | {"apps/portal/overlays/main/kustomization.yaml": ("100644", "new")}
            git.tree_files = AsyncMock(side_effect=lambda rev: new_tree if rev == "d" * 40 else old_tree)
            git.read.return_value = (
                "d" * 40,
                {PATH: FILE.replace(FIRST, SECOND), BASE + "kustomization.yaml": BASE_YAML},
            )
            for changed in (BASE + "deployment.yaml", "projects/base/policies/new.yaml"):
                original = new_tree.get(changed)
                new_tree[changed] = ("100644", "changed")
                with pytest.raises(HTTPException) as exc:
                    await submit(rollback)
                assert exc.value.status_code == 409
                if original:
                    new_tree[changed] = original
                else:
                    del new_tree[changed]
            git.write.return_value = {"commit": "c" * 40}
            sync.side_effect = [None, httpx.ConnectTimeout("timeout")]
            assert not (await submit(rollback))["submitted"]
            assert git.write.call_args.args[0] == "d" * 40
            git.read.return_value = ("e" * 40, {PATH: FILE, BASE + "kustomization.yaml": BASE_YAML})
            state["sync"] = "OutOfSync"
            assert (await submit())["retry"]
            sync.side_effect = None
            retry = releases.Change(
                action="retry", current=FIRST, target=FIRST, head="c" * 40, uid="uid", confirmation=APP
            )
            assert (await submit(retry))["submitted"]
            sync.assert_awaited_with(ctx.settings, APP, "project-lab-prod-apps", "c" * 40)
            assert git.write.await_count == 2
            assert [r["action"] for r in (await submit())["history"]] == [
                "retry",
                "rollback",
                "deploy",
                "deploy",
            ]
        finally:
            await db.pool.close()

    run(exercise)


def test_github_tree_comparison():
    from app.integrations.gitops import GitHub

    def handler(request):
        path = request.url.path
        if path.endswith("/main"):
            return httpx.Response(200, json={"object": {"sha": HEAD}})
        revision = path.split("/")[-1]
        if "/commits/" in path:
            return httpx.Response(200, json={"tree": {"sha": revision}})
        assert request.url.params["recursive"] == "1"
        return httpx.Response(
            200,
            json={
                "truncated": revision == "f" * 40,
                "tree": [
                    dict(path="apps", type="tree"),
                    dict(path=PATH, type="blob", mode="100644", sha=revision),
                ],
            },
        )

    async def exercise():
        async with httpx.AsyncClient(
            base_url="https://git.test/", transport=httpx.MockTransport(handler)
        ) as client:
            writer = GitHub(client, "org/repo")
            await writer.read([])
            for revision in (HEAD, "b" * 40):
                assert await writer.tree_files(revision) == {PATH: ("100644", revision)}
            with pytest.raises(HTTPException) as exc:
                await writer.tree_files("f" * 40)
            assert exc.value.status_code == 409

    run(exercise)
