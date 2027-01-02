import json
from contextlib import nullcontext
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from app.api import pipeline_access as access
from app.api.dependencies import Context
from app.core.auth import Principal

PROJECT = "project-lab"
UID = "12345678-1111-2222-3333-444444444444"
HEAD = "a" * 40
PATH = f"/projects/{PROJECT}/integrations/airflow/access"
DEV = access.ACCESS + "dev.json"
PROD = access.ACCESS + "prod.json"
KEY = PROJECT + "/airflow-dags"
PROFILE = {
    "actors": ["ci:approved"],
    "repository": "https://example.org/shared.git",
    "branch": "main",
    "images": {
        "python": {"repository": "example.org/python", "private": False},
        "private": {"repository": "example.org/project", "private": True},
    },
}


def files():
    return {
        DEV: "{}",
        PROD: "{}",
        access.PUBLISHERS: "{}",
        access.PROFILE: json.dumps(PROFILE),
        access.gitops.CATALOG: json.dumps({PROJECT: {"production": {"pods": 5}}}),
    }


def test_one_project_and_environment():
    before = files()
    review, changes = access.plan(before, PROJECT, "dev", UID, ["python"])
    assert not review["fixed"]
    assert set(changes) == {DEV, access.PUBLISHERS}
    cfg = json.loads(changes[access.PUBLISHERS])[KEY]
    assert cfg["actors"] == PROFILE["actors"] and set(cfg["images"]) == {"python"} and cfg["uid"] == UID
    updated = before | changes
    for bad in (updated, updated | {DEV: "{}"}):
        with pytest.raises(HTTPException):
            access.plan(bad, PROJECT, "dev", "recreated", ["python"])
    with pytest.raises(HTTPException):
        access.plan(updated, PROJECT, "dev", UID, ["python"])
    review, prod = access.plan(updated, PROJECT, "prod", "prod-uid", ["python"])
    assert review["fixed"] and set(prod) == {PROD}
    assert json.loads(prod[PROD])[PROJECT]["uid"] == "prod-uid"
    with pytest.raises(HTTPException):
        access.plan(updated, PROJECT, "prod", "prod-uid", ["private"])


def test_reject_unapproved_inputs():
    for aliases in ([], ["unknown"]):
        with pytest.raises(HTTPException):
            access.plan(files(), PROJECT, "dev", UID, aliases)
    with pytest.raises(HTTPException):
        access.plan(files(), PROJECT, "prod", UID)
    with pytest.raises(HTTPException):
        access.plan(files() | {access.marker(PROJECT): "freeze"}, PROJECT, "dev", UID)


def test_operator_only_and_revision_confirmation(monkeypatch):
    user = Principal(id="alice", name="Alice", projects=[PROJECT], roles={PROJECT: "owner"}, admin=False)
    settings = SimpleNamespace(
        kubernetes_mode="in-cluster",
        projects_file="projects",
        gitops_repository="repo",
        gitops_write_token="token",
        gitops_provider="github",
    )
    origin = "https://portal.example.test"
    ctx = Context(settings, SimpleNamespace(require_user=lambda: user, origin=origin, memberships=True))
    ctx.definitions = lambda: {PROJECT: SimpleNamespace(production=True)}
    app = FastAPI()
    app.include_router(access.router(ctx))
    remote = AsyncMock()
    remote.read.return_value = HEAD, files()
    remote.write.return_value = {"commit": "success"}
    monkeypatch.setattr(access.gitops, "writer", lambda *_: nullcontext(remote))
    monkeypatch.setattr(access, "state", lambda *_: {"uid": UID, "status": "Ready to enable"})
    path = PATH + "/dev"
    body = {"uid": UID, "head": HEAD, "aliases": ["python"]}
    headers = {"Origin": origin}
    with TestClient(app) as client:
        assert client.get(PATH).status_code == 403
        assert client.post(path, json=body, headers=headers).status_code == 403
        user.admin = True
        assert client.get(path).json()["head"] == HEAD
        assert client.post(path, json=body).status_code == 403
        for change in ({"head": "b" * 40}, {"uid": "other"}):
            assert client.post(path, json=body | change, headers=headers).status_code == 409
        remote.write.assert_not_called()
        assert client.post(path, json=body, headers=headers).json() == {"commit": "success"}
        remote.write.assert_awaited_once()
