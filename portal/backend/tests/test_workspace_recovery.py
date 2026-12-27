import asyncio
import os
from contextlib import nullcontext
from threading import Event
from types import SimpleNamespace as NS
from unittest.mock import Mock
from uuid import uuid4

import httpx
import pytest
from anyio import run
from fastapi import FastAPI, HTTPException
from kubernetes.client.exceptions import ApiException
from test_releases import context
from test_workspaces import IMAGE, OPTS

from app.api import workspaces
from app.db import Memberships
from app.integrations import workspaces as w


def workspace():
    core = Mock()
    ws = w.Workspaces(core, "project-lab", w.identity("issuer", "alice"), {"python": IMAGE})
    ws.check_policy = Mock()
    ws.apps = Mock()
    homes = []
    core.list_namespaced_persistent_volume_claim.return_value = NS(items=homes)
    core.read_namespaced_persistent_volume_claim.side_effect = lambda name, *a, **kw: NS(
        status=NS(phase="Bound"),
        spec=NS(storage_class_name="nfs-project" if name == "project-storage" else ""),
    )

    def create(ns, body, **kw):
        home = NS(
            metadata=NS(**body["metadata"], uid=str(uuid4()), deletion_timestamp=None),
            spec=NS(storage_class_name="nfs-workspace"),
        )
        homes.append(home)
        return home

    core.create_namespaced_persistent_volume_claim.side_effect = create
    ws.apps.read_namespaced_deployment.side_effect = ApiException(status=404)
    core.read_namespaced_service.side_effect = ApiException(status=404)
    return ws, homes


def owned(home):
    return NS(
        metadata=NS(
            deletion_timestamp=None,
            owner_references=[NS(kind="PersistentVolumeClaim", uid=home.metadata.uid)],
        )
    )


def test_recover_missing_deployment_and_lost_response():
    ws, homes = workspace()
    options = w.Options(**OPTS)
    ws.apps.create_namespaced_deployment.side_effect = [ApiException(status=403), None]
    with pytest.raises(HTTPException, match="home was kept"):
        ws.create(options)
    (home,) = homes
    ws.core.read_namespaced_service.side_effect = None
    ws.core.read_namespaced_service.return_value = owned(home)
    assert ws.create(options) == home.metadata.name
    ws.apps.read_namespaced_deployment.side_effect = None
    ws.apps.read_namespaced_deployment.return_value = owned(home)
    assert ws.create(options) == home.metadata.name
    assert ws.apps.create_namespaced_deployment.call_count == 2
    ws.core.create_namespaced_service.assert_called_once()
    ws.core.create_namespaced_persistent_volume_claim.assert_called_once()
    ws.core.delete_namespaced_persistent_volume_claim.assert_not_called()


def test_failure_before_service_and_conflicting_retry():
    ws, homes = workspace()
    options = w.Options(**OPTS)
    ws.core.create_namespaced_service.side_effect = [TimeoutError(), None]
    with pytest.raises(HTTPException, match="home was kept"):
        ws.create(options)
    (home,) = homes
    with pytest.raises(HTTPException, match="name already used"):
        ws.create(options.model_copy(update={"home": 20}))
    home.metadata.deletion_timestamp = "now"
    with pytest.raises(HTTPException, match="unavailable"):
        ws.create(options)
    home.metadata.deletion_timestamp = None
    assert ws.create(options) == home.metadata.name
    homes.append(home)
    with pytest.raises(HTTPException, match="name already used"):
        ws.create(options)
    ws.core.create_namespaced_persistent_volume_claim.assert_called_once()
    ws.core.delete_namespaced_persistent_volume_claim.assert_not_called()


@pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="requires dedicated test PostgreSQL")
def test_two_replicas_serialize_workspace_creation(monkeypatch):
    ctx, _ = context()
    ctx.auth.issuer = str(uuid4())
    db = ctx.auth.memberships = Memberships(os.environ["TEST_DATABASE_URL"], ctx.auth.issuer)
    ctx.settings.workspace_enabled = True
    manager = Mock()
    started = Event()
    finish = Event()

    def hold(options):
        started.set()
        assert finish.wait(5)
        return "ws-test"

    manager.create.side_effect = hold
    monkeypatch.setattr(workspaces, "connect", lambda *_: nullcontext(manager))
    app = FastAPI()
    app.include_router(workspaces.router(ctx))

    async def exercise():
        await db.open()
        try:
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app),
                base_url=ctx.auth.origin,
                headers={"Origin": ctx.auth.origin},
            ) as client:
                url = "/projects/project-lab/workspaces"
                first = asyncio.create_task(client.post(url, json=OPTS))
                try:
                    assert await asyncio.to_thread(started.wait, 3)
                    assert (await client.post(url, json=OPTS)).status_code == 409
                finally:
                    finish.set()
                assert (await first).status_code == 201
                manager.create.assert_called_once()
        finally:
            await db.pool.close()

    run(exercise)


def test_impossible_gpu_request_does_not_create_home():
    ws, homes = workspace()
    node = NS(
        metadata=NS(labels={"kubernetes.io/arch": "amd64"}), status=NS(allocatable={"nvidia.com/gpu": "1"})
    )
    ws.core.list_node.return_value = NS(items=[node, node], metadata=NS(_continue=None))
    options = w.Options(**(OPTS | {"gpu": 2}))
    with pytest.raises(HTTPException, match="NVIDIA GPUs"):
        ws.create(options)
    assert not homes
    node.status.allocatable["nvidia.com/gpu"] = "2"
    ws.create(options)
    assert len(homes) == 1
