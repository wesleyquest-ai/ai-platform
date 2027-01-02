from json import JSONDecodeError
from unittest.mock import AsyncMock

import httpx
import pytest
from anyio import run
from authlib.integrations.base_client import OAuthError
from authlib.oidc.core import UserInfo
from fastapi.testclient import TestClient
from test_auth import ORIGIN, configured_app

from app.core import auth

PATH = "/api/v1/auth/"
HEADERS = {"Origin": ORIGIN}


@pytest.fixture
def signed(monkeypatch):
    clock = [10000]
    monkeypatch.setattr(auth, "time", lambda: clock[0])
    monkeypatch.setattr(auth, "monotonic", lambda: clock[0])
    client = TestClient(configured_app(), base_url=ORIGIN)
    login = client.app.state.authentication
    login.client = AsyncMock()
    login.client.load_server_metadata.return_value = {"issuer": login.issuer}
    login.client.authorize_access_token.return_value = {
        "userinfo": UserInfo(sub="alice", groups=["/platform-admin"]),
        "refresh_token": "private",
    }
    login.client.fetch_access_token.return_value = {"refresh_token": "rotated", "id_token": "token"}
    login.client.parse_id_token.return_value = UserInfo(sub="alice", groups=[])
    client.cookies.set(login.login_cookie, run(login.logins.add, {"state": "pending"}))
    response = client.get(PATH + "callback", follow_redirects=False)
    assert response.headers["location"] == "/"
    assert "Max-Age=43200" in response.headers["set-cookie"]
    assert "private" not in response.headers["set-cookie"]
    return client, login, clock


def test_polling_and_cross_origin_cannot_extend(signed):
    client, login, clock = signed
    clock[0] += 7199
    response = client.get(PATH + "session")
    assert response.json()["user"]["admin"]
    assert "private" not in response.text
    assert client.post(PATH + "activity", headers={"Origin": "https://other.test"}).status_code == 403
    clock[0] += 1
    assert client.get(PATH + "session").json()["status"] == "signed_out"
    login.client.fetch_access_token.assert_not_awaited()


def test_rotation_role_change_and_maximum(signed):
    client, login, clock = signed
    for i in range(1, 12):
        clock[0] += 3600
        assert client.post(PATH + "activity", headers=HEADERS).status_code == 204
        login.client.fetch_access_token.assert_called_with(
            grant_type="refresh_token", refresh_token="private" if i == 1 else "rotated"
        )
        response = client.get(PATH + "session")
        assert response.json()["user"]["admin"] is False
        assert "rotated" not in response.text
    clock[0] += 3600
    assert client.post(PATH + "activity", headers=HEADERS).status_code == 401
    assert client.get(PATH + "session").json()["user"] is None


def test_transient_failure_and_rejection(signed):
    client, login, clock = signed
    clock[0] += 300
    login.client.fetch_access_token.side_effect = httpx.ReadTimeout("timeout")
    assert client.post(PATH + "activity", headers=HEADERS).status_code == 503
    assert client.get(PATH + "session").json()["status"] == "authenticated"
    login.client.fetch_access_token.side_effect = JSONDecodeError("bad gateway", "", 0)
    assert client.post(PATH + "activity", headers=HEADERS).status_code == 503
    assert client.get(PATH + "session").json()["status"] == "authenticated"
    login.client.fetch_access_token.side_effect = OAuthError("invalid_grant")
    assert client.post(PATH + "activity", headers=HEADERS).status_code == 401
    assert client.get(PATH + "session").json()["status"] == "signed_out"


def test_refresh_rejects_different_identity(signed):
    client, login, clock = signed
    clock[0] += 300
    login.client.parse_id_token.return_value = UserInfo(sub="bob")
    assert client.post(PATH + "activity", headers=HEADERS).status_code == 401
    assert client.get(PATH + "session").json()["status"] == "signed_out"


def test_logout_during_renewal(signed):
    client, login, clock = signed
    key = client.cookies[login.session_cookie]

    async def logout(**kwargs):
        await login.sessions.get(key, consume=True)
        return {"refresh_token": "rotated"}

    login.client.fetch_access_token.side_effect = logout
    clock[0] += 300
    assert client.post(PATH + "activity", headers=HEADERS).status_code == 401
    assert run(login.sessions.get, key) is None


@pytest.mark.parametrize(
    ("target", "expected"),
    [
        (
            "/projects/alpha/pipelines?tab=runs&x=%23#details",
            "/projects/alpha/pipelines?tab=runs&x=%23#details",
        ),
        ("https://elsewhere.test", "/"),
        ("//elsewhere.test", "/"),
        ("/\\elsewhere.test", "/"),
        ("/projects/../api/v1/auth/login", "/"),
        ("/projects/%2e%2e/api", "/"),
        ("/api/v1/auth/login", "/"),
        ("/projects?x=\r\n", "/"),
    ],
)
def test_oidc_return_and_original_deadline(signed, target, expected):
    from fastapi.responses import RedirectResponse

    client, login, clock = signed
    client.cookies.clear()
    login.client.authorize_redirect.return_value = RedirectResponse("https://login.example.test")
    login.client.authorize_access_token.return_value["userinfo"]["auth_time"] = (
        clock[0] - auth.SESSION_TTL + 60
    )
    start = client.get(PATH + "login", params={"returnTo": target}, follow_redirects=False)
    assert start.is_redirect
    assert login.client.authorize_redirect.call_args.kwargs["max_age"] == auth.SESSION_TTL
    result = client.get(PATH + "callback", follow_redirects=False)
    assert result.headers["location"] == expected
    assert client.get(PATH + "session").json()["status"] == "authenticated"
    clock[0] += 60
    assert client.get(PATH + "session").json()["status"] == "signed_out"


def test_manual_logout_blocks_automatic_login_and_handles_outage(signed):
    client, login, _ = signed
    client.post(PATH + "logout", headers=HEADERS)
    assert client.get(PATH + "session").json()["logged_out"]
    assert client.get(PATH + "login?auto=1", follow_redirects=False).headers["location"] == "/"
    login.client.authorize_redirect.assert_not_awaited()
    login.client.load_server_metadata.side_effect = httpx.ReadTimeout("unavailable")
    result = client.get(PATH + "login?returnTo=/projects", follow_redirects=False)
    assert result.headers["location"] == "/?auth=unavailable&returnTo=%2Fprojects"


@pytest.mark.parametrize("auth_time", [None, "10000", 20000, -40000])
def test_reject_invalid_authentication_time(signed, auth_time):
    client, login, _ = signed
    client.cookies.clear()
    client.cookies.set(login.login_cookie, run(login.logins.add, {"return_to": "/projects"}))
    login.client.authorize_access_token.return_value["userinfo"]["auth_time"] = auth_time
    result = client.get(PATH + "callback", follow_redirects=False)
    assert result.headers["location"] == "/?auth=failed&returnTo=%2Fprojects"
    assert client.get(PATH + "session").json()["status"] == "signed_out"


def test_real_authorization_request_keeps_return_path_on_server(monkeypatch):
    from urllib.parse import parse_qs, urlsplit

    client = TestClient(configured_app(), base_url=ORIGIN)
    login = client.app.state.authentication
    metadata = {"issuer": login.issuer, "authorization_endpoint": login.issuer + "/authorize"}
    monkeypatch.setattr(login.client, "load_server_metadata", AsyncMock(return_value=metadata))
    result = client.get(PATH + "login?returnTo=/projects", follow_redirects=False)
    query = parse_qs(urlsplit(result.headers["location"]).query)
    assert query["max_age"] == ["43200"]
    assert query["redirect_uri"] == [ORIGIN + PATH + "callback"]
    assert query["code_challenge_method"] == ["S256"]
    assert "returnTo" not in query and "prompt" not in query
    pending = run(login.logins.get, client.cookies[login.login_cookie])
    assert pending["return_to"] == "/projects"
    assert "_state_portal_" + query["state"][0] in pending


def test_users_return_path():
    assert auth.portal_return_path("/users?role=owner") == "/users?role=owner"
    assert auth.portal_return_path("/directory") == "/"
