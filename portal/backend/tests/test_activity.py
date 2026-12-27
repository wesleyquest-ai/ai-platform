import os
from contextlib import nullcontext
from types import SimpleNamespace as NS
from unittest.mock import Mock
from uuid import uuid4

import httpx
import pytest
from anyio import run
from fastapi import FastAPI, HTTPException
from test_releases import PROJECT, context

from app.api import activity
from app.api.workspaces import record_request
from app.db import Memberships
from app.services import workspaces as ws


@pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="dedicated PostgreSQL")
def test_activity_scope_counts_filters_and_workspace_outcomes(monkeypatch):
    ctx, user = context()
    db = ctx.auth.memberships = Memberships(os.environ["TEST_DATABASE_URL"], str(uuid4()))
    ctx.settings.workspace_enabled = True
    ctx.auth.issuer = db.issuer
    monkeypatch.setattr(ws, "confirmed", lambda ctx, op: op["workspace_id"] == "ws-ok")
    app = FastAPI()
    app.include_router(activity.router(ctx))

    async def exercise():
        await db.open()
        try:
            async with db.pool.connection() as conn:
                await conn.execute(
                    """INSERT INTO project_changes (issuer,project,actor,kind,definition,failure)
                    VALUES (%s,%s,'another','create','{}','private diagnostic')""",
                    (db.issuer, PROJECT),
                )
                await conn.execute(
                    """INSERT INTO service_operations
                    (issuer,actor,username,project,environment,service,action,target)
                    VALUES (%s,'another','Alice',%s,'prod','api','deploy','{"admin":true}')""",
                    (db.issuer, PROJECT),
                )
            async with record_request(db, user, PROJECT, "create", "training", "ws-ok"):
                pass
            with pytest.raises(HTTPException):
                async with record_request(db, user, PROJECT, "stop", "training"):
                    raise HTTPException(409, "private diagnostic")
            async with record_request(db, user, "project-removed", "delete", "old"):
                pass
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url=ctx.auth.origin
            ) as client:

                async def feed(**params):
                    response = await client.get("/activity", params=params)
                    assert response.status_code == 200, response.text
                    assert "private diagnostic" not in response.text or user.admin
                    return response.json()

                assert (await client.get("/activity/running")).json() == {"running": 2}
                await ws.verify_pending(ctx)
                assert (await client.get("/activity/running")).json() == {"running": 1}
                result = await feed(status="Failed")
                assert result["counts"] == dict(total=4, failed=2, running=1, succeeded=1)
                assert len(result["items"]) == 2
                (item,) = (await feed(q="Deploy service", resource="deployment", hours="24"))["items"]
                assert item["service"] == "api" and "target" not in item
                assert not (await feed(service="api", environment="dev"))["items"]
                assert (await feed(service="api", environment="prod"))["items"] == [item]
                user.roles[PROJECT] = "developer"
                assert (await client.get("/activity/running")).json() == {"running": 0}
                assert not (await feed(operation=item["id"]))["items"]
                assert (await feed(project=PROJECT, q="training"))["counts"]["total"] == 2
                user.projects = []
                assert not (await feed())["items"]
                user.admin = True
                assert (await feed())["counts"]["total"] == 5
                async with db.pool.connection() as conn:
                    await conn.execute(
                        """UPDATE workspace_operations SET started_at=now()-interval '16 minutes'
                                          WHERE issuer=%s AND phase='verify'""",
                        (db.issuer,),
                    )
                await ws.verify_pending(ctx)
                assert (await feed(project="project-removed"))["counts"]["failed"] == 1
                assert (await feed(operation=item["id"]))["items"] == [item]
                async with record_request(db, user, PROJECT, "configure", "training", "ws-ok") as record:
                    record["changes"] = {"before_cpu": 500, "cpu": 1000}
                (configuration,) = (await feed(operation=str(record["operation_id"])))["items"]
                assert configuration["target"] == record["changes"]
                assert configuration["status"] == "Succeeded"
                user.admin = False
                user.id = "unrelated"
                assert (await feed(operation=str(record["operation_id"])))["items"] == []
        finally:
            await db.pool.close()

    run(exercise)


def test_verify_observes_readiness_restart_token_shutdown_and_cleanup(monkeypatch):
    ctx, _ = context()
    ctx.auth.issuer = "test"
    manager = Mock()
    monkeypatch.setattr(ws, "connect", lambda *_: nullcontext(manager))
    op = dict(id=uuid4(), actor="user", project=PROJECT, workspace_id="ws-test", action="create")
    manager.deployment.return_value = NS(metadata=NS(deletion_timestamp=None), status=NS(ready_replicas=1))
    ready = NS(type="Ready", status="False")
    pod = NS(
        metadata=NS(deletion_timestamp=None, annotations={}), status=NS(phase="Running", conditions=[ready])
    )
    pods = manager.core.list_namespaced_pod.return_value
    pods.items = [pod]
    assert not ws.confirmed(ctx, op)
    ready.status = "True"
    assert ws.confirmed(ctx, op)
    assert ws.confirmed(ctx, op | {"action": "start"})
    op["action"] = "restart"
    assert not ws.confirmed(ctx, op)
    pod.metadata.annotations[ws.RESTART] = str(op["id"])
    assert ws.confirmed(ctx, op)
    pod.metadata.deletion_timestamp = "now"
    assert not ws.confirmed(ctx, op)
    manager.deployment.return_value = None
    op["action"] = "stop"
    assert not ws.confirmed(ctx, op)
    pods.items = []
    assert ws.confirmed(ctx, op)
    op["action"] = "delete"
    manager.core.read_namespaced_persistent_volume_claim.return_value = None
    manager.apps.read_namespaced_deployment.return_value = None
    assert not ws.confirmed(ctx, op)
    manager.core.read_namespaced_service.return_value = None
    assert ws.confirmed(ctx, op)


@pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="dedicated PostgreSQL")
def test_pipeline_reconciliation_does_not_repeat_submission(monkeypatch):
    from app.services import pipeline_activity as monitor

    ctx, user = context()
    db = ctx.auth.memberships = Memberships(os.environ["TEST_DATABASE_URL"], str(uuid4()))
    ctx.auth.issuer = db.issuer
    client = Mock()
    client.start.side_effect = HTTPException(503, "response lost")
    monkeypatch.setattr(monitor.airflow, "session", lambda *_: nullcontext(client))
    observe = Mock(return_value="success")
    monkeypatch.setattr(monitor, "observe", observe)
    app = FastAPI()
    app.include_router(activity.router(ctx))

    async def exercise():
        await db.open()
        try:
            args = (ctx, user, PROJECT, "train", uuid4(), {"uid": "namespace"})
            for code in (503, 409):
                with pytest.raises(HTTPException) as error:
                    await monitor.submit(*args)
                assert error.value.status_code == code
            with pytest.raises(HTTPException) as blocked:
                await monitor.submit(ctx, user, PROJECT, "train", uuid4(), {"uid": "namespace"})
            assert blocked.value.status_code == 409
            async with db.pool.connection() as conn:
                await conn.execute(
                    "UPDATE pipeline_operations SET check_after=now() WHERE issuer=%s", (db.issuer,)
                )
            await monitor.tick(ctx)
            await monitor.tick(ctx)
            client.start.assert_called_once()
            observe.assert_called_once()
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url=ctx.auth.origin
            ) as api:
                result = await api.get("/activity", params={"resource": "pipeline", "project": PROJECT})
                (op,) = result.json()["items"]
                assert op["service"] == "train" and op["status"] == "Succeeded"
                assert op["run_id"] == "portal__" + str(args[4])
                with pytest.raises(HTTPException):
                    await monitor.submit(ctx, user, PROJECT, "train", uuid4(), {"uid": "namespace"})
                async with db.pool.connection() as conn:
                    await conn.execute(
                        """UPDATE pipeline_operations SET check_after=now(),
                        updated_at=now()-interval '16 minutes' WHERE issuer=%s AND phase='request'""",
                        (db.issuer,),
                    )
                observe.side_effect = HTTPException(503)
                await monitor.tick(ctx)
                tracked = await api.get("/activity", params={"status": "Unconfirmed"})
                assert tracked.json()["counts"]["unconfirmed"] == 1
                assert tracked.json()["counts"]["failed"] == 0
                assert tracked.json()["items"][0]["phase"] == "unconfirmed"
                assert client.start.call_count == 2
        finally:
            await db.pool.close()

    run(exercise)


@pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="dedicated PostgreSQL")
def test_pipeline_shared_status_and_release_history(monkeypatch):
    import asyncio

    from app.services import pipeline_monitor as monitor

    ctx, user = context()
    db = ctx.auth.memberships = Memberships(os.environ["TEST_DATABASE_URL"], str(uuid4()))
    dag = PROJECT + "-daily"
    keys = [(PROJECT, env, env + "-uid", dag) for env in ("dev", "prod")]
    reads = []

    def collect(cfg, dag, created):
        reads.append(cfg["environment"])
        return dict(paused=False, runs=[dict(state="failed", type="scheduled")])

    monkeypatch.setattr(monitor.airflow, "recent", collect)
    monkeypatch.setattr(
        monitor, "binding", lambda ctx, row, env: ({"environment": env, "dags": [dag]}, None)
    )
    monkeypatch.setattr(monitor.deployments, "platform_sync", lambda *_: {})

    async def exercise():
        await db.open()
        try:
            await monitor.snapshots(db, keys)
            await asyncio.gather(monitor.refresh(ctx), monitor.refresh(ctx))
            assert sorted(reads) == ["dev", "prod"]
            states = await monitor.snapshots(db, keys)
            assert states[PROJECT, "prod", dag]["snapshot"]["runs"][0]["type"] == "scheduled"
            async with db.pool.connection() as conn:
                await conn.execute(
                    "UPDATE pipeline_snapshots SET check_after=now() WHERE environment='prod'"
                    " AND issuer=%s",
                    (db.issuer,),
                )
            monkeypatch.setattr(monitor.airflow, "recent", Mock(side_effect=HTTPException(503)))
            await monitor.refresh(ctx)
            states = await monitor.snapshots(db, keys)
            latest = states[PROJECT, "prod", dag]
            assert latest["snapshot"] is None and latest["previous"]["state"] == "failed"
            assert states[PROJECT, "dev", dag]["snapshot"]["runs"][0]["state"] == "failed"
            new = await monitor.snapshots(db, [(PROJECT, "dev", "new", dag)])
            assert new[PROJECT, "dev", dag]["snapshot"] is None
            review = dict(uid="prod-uid", target="stamp", revision="abc")
            oid = await monitor.reserve(db, user, PROJECT, dag, "promote", review)
            with pytest.raises(HTTPException):
                await monitor.reserve(db, user, PROJECT, dag, "rollback", review)
            await monitor.record(db, oid, "syncing", commit="commit")
            await monitor.record(db, oid, "syncing")
            monkeypatch.setattr(monitor, "binding", lambda *_: ({"dags": [dag]}, None))
            api = Mock()
            monkeypatch.setattr(monitor.airflow, "session", lambda *_: nullcontext(api))
            row = dict(dag=dag, target="stamp", git_commit="commit")
            api.request.return_value = {"description": "old"}
            assert monitor.verify(ctx, row, [dict(sync="Synced", revision="commit")]) == "loading"
            api.request.return_value = {"description": "stamp", "has_import_errors": True}
            assert monitor.verify(ctx, row, []) == "syncing"
            api.request.return_value = {"description": "stamp"}
            async with db.pool.connection() as conn:
                await conn.execute("UPDATE pipeline_releases SET check_after=now() WHERE id=%s", (oid,))
            await monitor.reconcile(ctx)
            async with db.pool.connection() as conn:
                cur = await conn.execute("SELECT milestones FROM pipeline_releases WHERE id=%s", (oid,))
                milestones = (await cur.fetchone())["milestones"]
                assert [e["phase"] for e in milestones] == ["syncing", "verified"]
                assert milestones[0]["revision"] == "commit"
                cur = await conn.execute("SELECT * FROM activity_feed WHERE id=%s", (oid,))
                event = await cur.fetchone()
                assert (event["phase"], event["action"], event["environment"]) == (
                    "verified",
                    "promote",
                    "prod",
                )
            app = FastAPI()
            app.include_router(activity.router(ctx))
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url=ctx.auth.origin
            ) as client:
                response = await client.get("/activity", params={"operation": str(oid)})
                assert response.json()["items"][0]["milestones"] == milestones
                user.projects = []
                user.roles = {}
                hidden = await client.get("/activity", params={"operation": str(oid)})
                assert hidden.json()["items"] == []
        finally:
            await db.pool.close()

    run(exercise)


@pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="dedicated PostgreSQL")
def test_two_workers_recover_controls_without_replaying(monkeypatch):
    import asyncio
    from unittest.mock import AsyncMock

    from app.services import pipeline_monitor as monitor

    ctx, user = context()
    db = ctx.auth.memberships = Memberships(os.environ["TEST_DATABASE_URL"], str(uuid4()))
    dag = PROJECT + "-train"
    app = dict(
        name="onprem-airflow-dev", sync="Synced", health="Healthy", operation="Succeeded", revision="b" * 40
    )
    monkeypatch.setattr(monitor.deployments, "platform_sync", lambda *_: {"airflow-dev": [app]})
    monkeypatch.setattr(monitor, "binding", lambda *args: ({"dags": []}, None))
    includes = AsyncMock(return_value=True)
    monkeypatch.setattr(monitor.gitops, "includes_revision", includes)
    recovered = AsyncMock(return_value="a" * 40)
    monkeypatch.setattr(monitor.gitops, "confirmed_revision", recovered)

    async def exercise():
        await db.open()

        async def observe(oid):
            async with db.pool.connection() as conn:
                await conn.execute("UPDATE pipeline_releases SET check_after=now() WHERE id=%s", (oid,))
            await asyncio.gather(monitor.reconcile(ctx), monitor.reconcile(ctx))
            async with db.pool.connection() as conn:
                return await (
                    await conn.execute("SELECT phase FROM pipeline_releases WHERE id=%s", (oid,))
                ).fetchone()

        try:
            review = dict(uid="dev-uid", target="t", revision="r")
            oid = await monitor.reserve(db, user, PROJECT, dag, "delete", review, "dev")
            assert (await observe(oid))["phase"] == "syncing"
            recovered.assert_awaited_once_with(ctx.settings, oid)
            assert (await observe(oid))["phase"] == "verified"
            includes.assert_awaited_once_with(ctx.settings, "a" * 40, "b" * 40)
            info = {"is_paused": True, "description": "stable"}
            api = Mock()
            api.request.return_value = info
            monkeypatch.setattr(monitor.airflow, "session", lambda *_: nullcontext(api))
            review.update(target=monitor.schedule_target(dag, "pause", info))
            oid = await monitor.reserve(db, user, PROJECT, dag, "pause", review, "dev")
            assert (await observe(oid))["phase"] == "verified"
            api.request.assert_called_once_with()
        finally:
            await db.pool.close()

    asyncio.run(exercise())
