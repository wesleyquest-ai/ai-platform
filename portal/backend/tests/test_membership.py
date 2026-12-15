import httpx
import pytest
from fastapi import HTTPException
from pydantic import SecretStr

from app.integrations import membership


@pytest.fixture
def anyio_backend():
    return "asyncio"


@pytest.mark.anyio
async def test_keycloak_group_scope(monkeypatch):
    writes = []

    def handler(request):
        path = request.url.path
        if path.endswith("/token"):
            return httpx.Response(200, json={"access_token": "stub"})
        assert request.headers["Authorization"] == "Bearer stub"
        prefix = "/admin/realms/ai-platform"
        if path == prefix + "/group-by-path/projects/project-a":
            return httpx.Response(200, json={"path": "/projects/project-a", "id": "gid"})
        if path in {prefix + "/users", prefix + "/groups/gid/members"}:
            return httpx.Response(200, json=[{"id": "abc", "username": "dev", "other": "ignored"}])
        assert path == prefix + "/users/abc/groups/gid"
        writes.append(request.method)
        return httpx.Response(204)

    original = httpx.AsyncClient
    monkeypatch.setattr(
        httpx, "AsyncClient", lambda **kw: original(transport=httpx.MockTransport(handler), **kw)
    )
    args = ("https://auth.test/realms/ai-platform", "https://admin.test", SecretStr("secret"), "project-a")
    assert (await membership.access(*args))[0].model_dump() == {"id": "abc", "username": "dev"}
    await membership.access(*args, membership.Edit(action="add", username="dev"))
    with pytest.raises(HTTPException):
        await membership.access(*args, membership.Edit(action="remove", username="dev", member_id="wrong"))
    await membership.access(*args, membership.Edit(action="remove", username="dev", member_id="abc"))
    assert writes == ["PUT", "DELETE"]


@pytest.mark.anyio
async def test_provision_group_only_under_projects(monkeypatch):
    import json

    created = []

    def handler(request):
        path = request.url.path
        if path.endswith("/token"):
            return httpx.Response(200, json={"access_token": "stub"})
        if path.endswith("/group-by-path/projects"):
            return httpx.Response(200, json={"path": "/projects", "id": "parent"})
        if path.endswith("/group-by-path/projects/project-c"):
            if not created:
                return httpx.Response(404)
            return httpx.Response(200, json={"path": "/projects/project-c", "id": "child"})
        assert path.endswith("/groups/parent/children") and request.method == "POST"
        created.append(json.loads(request.content))
        return httpx.Response(201)

    original = httpx.AsyncClient
    monkeypatch.setattr(
        httpx, "AsyncClient", lambda **kw: original(transport=httpx.MockTransport(handler), **kw)
    )
    args = ("https://auth.test/realms/ai-platform", "https://admin.test", SecretStr("secret"), "project-c")
    for _ in range(2):
        await membership.access(*args, ensure_group=True)
    assert created == [{"name": "project-c"}]
