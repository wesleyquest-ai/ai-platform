import json
import os
from contextlib import asynccontextmanager, nullcontext
from types import SimpleNamespace as NS
from unittest.mock import AsyncMock, Mock
from uuid import uuid4

import pytest
from anyio import run
from fastapi import HTTPException
from test_releases import context
from test_services import PROJECT, SPEC

from app.api import promotions, releases, rollout, services
from app.catalog import adapter
from app.db import Memberships
from app.integrations import gitops
from app.services import service_operations


def test_versions():
    assert promotions.suggestions(None) == {"first": "v1.0.0"}
    assert promotions.suggestions("v2.9.99") == {"patch": "v2.9.100", "minor": "v2.10.0", "major": "v3.0.0"}
    assert promotions.numbers("v2.10.0") > promotions.numbers("v2.9.99")
    for invalid in ("v1.0.00", "latest", "v2.0", "v2.0.1-dev", None):
        with pytest.raises(HTTPException):
            promotions.numbers(invalid)


def test_live_headroom(monkeypatch):
    hard = {
        "pods": "5",
        "requests.cpu": "1",
        "limits.cpu": "1",
        "requests.memory": "2Gi",
        "limits.memory": "2Gi",
    }
    quota = NS(hard=hard, used=dict.fromkeys(hard, "0"))
    rule = NS(max_surge="25%", max_unavailable="25%")
    amounts = {"cpu": "250m", "memory": "256Mi"}
    pod = NS(
        containers=[NS(resources=NS(requests=amounts, limits=amounts))], init_containers=[], overhead=None
    )
    dep = NS(
        metadata=NS(name="demo"),
        spec=NS(replicas=2, strategy=NS(rolling_update=rule), template=NS(spec=pod)),
    )
    monkeypatch.setattr(rollout, "_core_api", lambda *_: nullcontext(Mock()))
    monkeypatch.setattr(rollout, "current_quota", lambda *_: quota)
    monkeypatch.setattr(rollout, "_pages", lambda *_: [dep])

    def check():
        rollout.production_capacity(context()[0].settings, "project-lab-prod", "demo")

    check()
    for k, v in (("pods", "5"), ("requests.cpu", "800m"), ("limits.memory", "2Gi")):
        quota.used[k] = v
        with pytest.raises(HTTPException, match="headroom"):
            check()
        quota.used[k] = "0"
    rule.max_surge = 0
    with pytest.raises(HTTPException, match="zero unavailable"):
        check()


@pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="dedicated PostgreSQL")
def test_first_promotion_and_digest_only_update(monkeypatch):
    ctx, user = context()
    ctx.auth.issuer = str(uuid4())
    db = ctx.auth.memberships = Memberships(os.environ["TEST_DATABASE_URL"], ctx.auth.issuer)
    limits = dict(
        cpuRequestMillis=1000, cpuLimitMillis=1000, memoryRequestMiB=2048, memoryLimitMiB=2048, pods=5
    )
    catalog = {
        PROJECT: dict(
            id=PROJECT,
            name="Lab",
            development=limits,
            production=dict(**limits, storageQuota=dict(claims=2, requestsGi=10)),
        )
    }
    ctx.definitions = lambda: adapter.validate_python(catalog)
    url = ctx.settings.gitops_web_url
    ctx.settings.apps_domain = "apps.example.test"
    development = SPEC.model_copy(update={"exposure": "public"})
    entries, _ = services.service_runtime.prepare(
        "demo",
        services.service_runtime.Runtime(
            variables={"APP_ENV": "development"}, secrets={"API_KEY": "development-only"}
        ),
        [],
    )
    files = services.manifests(PROJECT, "dev", development, url, entries=entries) | {
        gitops.CATALOG: json.dumps(catalog)
    }
    head = "a" * 40
    commits = []
    git = Mock()
    git.read = AsyncMock(side_effect=lambda paths: (head, {k: files.get(k) for k in paths}))
    git.tree_files = AsyncMock(side_effect=lambda _: files.copy())

    async def write(expected, updates, *args):
        nonlocal head
        assert head == expected
        commits.append(updates)
        files.update(updates)
        head = chr(ord(head[0]) + 1) * 40
        return {"commit": head}

    git.write = write

    @asynccontextmanager
    async def writer(*_):
        yield git

    monkeypatch.setattr(gitops, "writer", writer)
    monkeypatch.setattr(services, "check_cluster", lambda *_: True)
    monkeypatch.setattr(services.registry, "verify", AsyncMock())
    check = Mock()
    monkeypatch.setattr(releases, "production_capacity", check)
    sync = AsyncMock()
    monkeypatch.setattr(releases, "sync", sync)
    ready = True
    initial = True

    def snapshot(settings, project, env, name):
        row = dict(
            managed=True,
            operation="Succeeded",
            busy=False,
            sync="Synced",
            health="Healthy",
            revision=head,
            initial=initial and env == "prod",
        )
        return (
            f"{PROJECT}-demo-{env}",
            env + "-uid",
            promotions.paths(PROJECT, name, env)[0],
            env == "dev",
            row,
        )

    monkeypatch.setattr(releases, "snapshot", snapshot)
    monkeypatch.setattr(service_operations, "observe", lambda *_: ({}, True if ready else "rollout"))

    async def exercise():
        nonlocal head, initial, ready
        await db.open()
        try:
            await db.login(user.id, user.name)
            async with db.pool.connection() as conn:
                await conn.execute(
                    "INSERT INTO project_members VALUES (%s,%s,%s,'owner')", (db.issuer, PROJECT, user.id)
                )

            async def submit(request=None):
                return await promotions.plan(ctx, user, PROJECT, "demo", request)

            user.roles[PROJECT] = "developer"
            with pytest.raises(HTTPException) as exc:
                await submit()
            assert exc.value.status_code == 403
            user.roles[PROJECT] = "owner"
            info = await submit()
            assert info["production_uid"] is None and info["resources"].replicas == 2
            assert info["resources"].exposure == "internal"
            request = promotions.Promotion(
                head=head,
                uid=info["uid"],
                digest=SPEC.digest,
                production_uid=None,
                confirmation=info["application"],
                resources=promotions.Production(
                    cpu=200, memory=256, replicas=3, readiness_path="/ready", exposure="authenticated"
                ),
            )
            ready = False
            with pytest.raises(HTTPException):
                await submit(request)
            ready = True
            with pytest.raises(HTTPException):
                await submit(request.model_copy(update={"uid": "replaced"}))
            assert not commits
            result = await submit(request)
            path = promotions.paths(PROJECT, "demo", "prod")[0]
            record = "releases/project-lab/demo.json"
            assert '"version": "v1.0.0"' in commits[0][record]
            assert len(commits[0]) == 3 and path in commits[0]
            services.registry.verify.assert_awaited_with(
                ctx.settings, PROJECT + "-prod", SPEC.repository, None, SPEC.digest
            )
            assert "API_KEY" not in files[path] and "APP_ENV" not in files[path]
            assert "/ready" in files[path]
            sync.assert_not_awaited()
            async with db.pool.connection() as conn:
                await conn.execute(
                    "UPDATE service_operations SET checked_at=now()-interval '1 minute' WHERE id=%s",
                    (result["operation_id"],),
                )
            await service_operations.tick(db, ctx.settings, promotions.first_sync)
            sync.assert_awaited_with(ctx.settings, "project-lab-demo-prod", "project-lab-prod-apps", head)
            async with db.pool.connection() as conn:
                row = await (
                    await conn.execute(
                        "SELECT target FROM service_operations WHERE id=%s", (result["operation_id"],)
                    )
                ).fetchone()
                assert row["target"]["uid"] == "prod-uid" and not row["target"].get("first")
            initial = False
            head = "c" * 40
            new = "sha256:" + "9" * 64
            dev = promotions.paths(PROJECT, "demo", "dev")[0]
            files[dev] = files[dev].replace(SPEC.digest, new)
            previous = files[path]
            info = await submit()
            assert info["resources"].replicas == 3
            assert info["resources"].exposure == "authenticated"
            update = request.model_copy(
                update=dict(head=head, digest=new, production_uid="prod-uid", resources=None)
            )
            assert info["versions"] == {"patch": "v1.0.1", "minor": "v1.1.0", "major": "v2.0.0"}
            with pytest.raises(HTTPException, match="higher"):
                await submit(update.model_copy(update={"version": "v1.0.0"}))
            with pytest.raises(HTTPException, match="both model"):
                await submit(update.model_copy(update={"model_name": "forecast"}))
            check.side_effect = HTTPException(409, "Insufficient quota for pods.")
            with pytest.raises(HTTPException):
                await submit(update)
            assert len(commits) == 1
            check.side_effect = None
            await submit(update)
            assert commits[1][path] == previous.replace(SPEC.digest, new)
            assert '"version": "v1.0.1"' in commits[1][record]
            sync.assert_awaited_with(ctx.settings, "project-lab-demo-prod", "project-lab-prod-apps", head)
            history = await releases.release(ctx, user, PROJECT, "prod", "demo")
            assert history["history"][0]["previous_image"].endswith(SPEC.digest)
        finally:
            await db.pool.close()

    run(exercise)
