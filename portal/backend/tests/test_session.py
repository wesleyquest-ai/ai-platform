from json import JSONDecodeError
from unittest.mock import AsyncMock

import httpx
import pytest
from anyio import run
from authlib.integrations.base_client import OAuthError
from authlib.oidc.core import UserInfo
from fastapi.testclient import TestClient
from test_auth import ORIGIN, configured_app

from app import auth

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
