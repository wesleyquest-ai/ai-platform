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

from app.api import releases
from app.api.dependencies import Context
from app.auth import Principal
from app.db import Memberships
from app.integrations import deployments

PROJECT = "project-lab"
APP = "project-lab-demo-api-prod"
HEAD = "a" * 40
FIRST = "sha256:" + "1" * 64
SECOND = "sha256:" + "2" * 64
FILE = f"""apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
namespace: project-lab-prod
images:
- name: demo-api
  newName: registry.test/team/demo-api
  digest: {FIRST}
"""
PATH = "apps/project-lab/demo-api/overlays/production/kustomization.yaml"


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
    api.include_router(releases.router(ctx))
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
    ctx, user = context()
    ctx.auth.issuer = str(uuid4())
    db = ctx.auth.memberships = Memberships(os.environ["TEST_DATABASE_URL"], ctx.auth.issuer)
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
            git.write.return_value = {"commit": "c" * 40}
            sync.side_effect = [None, httpx.ConnectTimeout("timeout")]
            assert not (await submit(rollback))["submitted"]
            git.read.return_value = ("c" * 40, {PATH: FILE})
            state["sync"] = "OutOfSync"
            assert (await submit())["retry"]
            sync.side_effect = None
            retry = releases.Change(
                action="retry", current=FIRST, target=FIRST, head="c" * 40, uid="uid", confirmation=APP
            )
            assert (await submit(retry))["submitted"]
            assert git.write.await_count == 2
            assert [r["action"] for r in (await submit())["history"]] == ["retry", "rollback", "deploy"]
        finally:
            await db.pool.close()

    run(exercise)
