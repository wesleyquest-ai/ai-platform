import json
import os
import uuid
from contextlib import nullcontext
from unittest.mock import Mock

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.api import registries as routes
from app.auth import Principal
from app.main import Settings, create_app

PROFILE = {
    "revision": 0,
    "name": "images",
    "host": "registry.example.org",
    "path": "team/",
    "repository": "team/api",
    "username": "reader",
    "token": "test-only-token",
    "default": True,
}


@pytest.mark.parametrize(
    "change",
    [
        {"host": "localhost"},
        {"host": "127.0.0.1"},
        {"host": "host.example/path"},
        {"realm": "https://token@host.example.org/auth"},
        {"realm": "http://host.example.org/auth"},
        {"path": "team/other"},
        {"repository": "team2/api"},
        {"path": "../"},
    ],
)
def test_reject_registry_fields(change):
    with pytest.raises(HTTPException):
        routes.validate(routes.Profile(**{**PROFILE, **change}))


@pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="dedicated PostgreSQL")
def test_admin_registry(tmp_path, monkeypatch):
    origin = "https://localhost"
    path = tmp_path / "projects.json"
    path.write_text(
        json.dumps(
            {
                "project-c": {
                    "id": "project-c",
                    "name": "Project C",
                    "development": {
                        "cpuRequestMillis": 500,
                        "cpuLimitMillis": 1000,
                        "memoryRequestMiB": 512,
                        "memoryLimitMiB": 1024,
                        "pods": 2,
                    },
                }
            }
        )
    )
    settings = Settings(
        _env_file=None,
        database_url=os.environ["TEST_DATABASE_URL"],
        origin=origin,
        oidc_issuer=origin + "/realms/" + str(uuid.uuid4()),
        oidc_client_id="test",
        oidc_client_secret="test",
        projects_file=path,
        kubernetes_mode="in-cluster",
    )
    app = create_app(settings)
    api = Mock()
    ns = tmp_path / "ns"
    ns.write_text("portal-dev")
    monkeypatch.setattr(routes.reg, "NAMESPACE", ns)
    monkeypatch.setattr(routes, "_core_api", lambda *_: nullcontext(api))
    stored = {}

    def read(*args, **kw):
        assert args == ("portal-registry-credentials", "portal-dev")
        return Mock(data=stored.copy(), metadata=Mock(resource_version="1"))

    def patch(name, namespace, ops, **kw):
        assert ops[0]["op"] == "test"
        stored.clear()
        stored.update(ops[1]["value"])

    api.read_namespaced_secret.side_effect = read
    api.patch_namespaced_secret.side_effect = patch
    import httpx

    def handler(req):
        if req.method == "HEAD":
            return httpx.Response(200, headers={"docker-content-digest": "sha256:" + "1" * 64})
        return httpx.Response(200, json={"tags": ["latest"]})

    old = httpx.AsyncClient
    monkeypatch.setattr(
        httpx, "AsyncClient", lambda **kw: old(transport=httpx.MockTransport(handler), **kw)
    )
    base = "/api/v1/admin/registries"
    headers = {"Origin": origin}
    with TestClient(app, base_url=origin) as client:
        auth = app.state.authentication
        for admin in (False, True):
            user = Principal(id="operator", name="Operator", admin=admin)
            client.cookies.set(auth.session_cookie, client.portal.call(auth.sessions.add, user))
            if not admin:
                assert client.get(base).status_code == 403
        assert client.post(base + "/save", json=PROFILE).status_code == 403
        bad = client.post(base + "/test", json={**PROFILE, "name": "?"}, headers=headers)
        assert bad.status_code == 422 and PROFILE["token"] not in bad.text
        assert client.post(base + "/test", json=PROFILE, headers=headers).status_code == 200
        assert not stored
        assert client.post(base + "/save", json=PROFILE, headers=headers).status_code == 200
        assert len(stored) == 1
        current = client.get(base)
        assert current.json()["default"] == "images" and "ref" not in current.json()["profiles"]["images"]
        assert PROFILE["token"] not in current.text and next(iter(stored.values())) not in current.text
        assert client.post(base + "/save", json=PROFILE, headers=headers).status_code == 409
        saved = {**PROFILE, "revision": 1, "username": "", "token": ""}
        assert (
            client.post(
                base + "/test", json={**saved, "host": "new.example.org"}, headers=headers
            ).status_code
            == 422
        )
        assert client.post(base + "/test", json=saved, headers=headers).status_code == 200
        rule = {"revision": 1, "dev": "images", "path": "outside/api"}
        url = base + "/projects/project-c"
        assert client.post(url, json=rule, headers=headers).status_code == 422
        rule["path"] = "team/api"
        assert client.post(url, json=rule, headers=headers).status_code == 200
        assert client.get(base).json()["projects"]["project-c"]["path"] == "team/api"
        client.portal.call(auth.memberships.remove_deleted_grants, {"project-c"})
        assert not client.get(base).json()["projects"]
