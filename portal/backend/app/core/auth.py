import asyncio
import logging
import re
from collections import OrderedDict
from collections.abc import Mapping
from hashlib import sha256
from json import JSONDecodeError
from pathlib import Path
from secrets import token_urlsafe
from time import monotonic, time
from typing import Generic, Literal, TypeVar
from urllib.parse import urlencode, urlsplit

import httpx
from authlib.integrations.base_client import OAuthError
from authlib.integrations.starlette_client import OAuth
from authlib.oidc.core import UserInfo
from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import RedirectResponse
from joserfc.errors import JoseError
from pydantic import (
    BaseModel,
    Field,
    HttpUrl,
    RedisDsn,
    SecretStr,
    TypeAdapter,
    ValidationError,
    model_validator,
)
from redis.asyncio import Redis

from .. import catalog, db

logger = logging.getLogger(__name__)
AUTH_PATH = "/api/v1/auth"
CALLBACK_PATH = f"{AUTH_PATH}/callback"
SESSION_TTL = 12 * 3600
IDLE_TTL = 2 * 3600
REFRESH_INTERVAL = 240
LOGIN_TTL = 300
AUTH_HEADERS = {"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"}
OIDC_ERRORS = (OAuthError, JoseError, httpx.HTTPError, ValueError, RuntimeError)

LOOPBACK = {"localhost", "127.0.0.1", "::1", "[::1]"}
SESSION_ID = re.compile(r"[A-Za-z0-9_-]{43}")

T = TypeVar("T")


class ExpiringStore(Generic[T]):
    """Process-local storage for development."""

    def __init__(self, ttl: int, capacity: int):
        self.ttl = ttl
        self.capacity = capacity
        self.entries: OrderedDict[str, tuple[float, T]] = OrderedDict()

    async def add(self, value: T, *, ttl: int | None = None) -> str:
        now = monotonic()
        while self.entries and next(iter(self.entries.values()))[0] <= now:
            self.entries.popitem(last=False)
        if len(self.entries) >= self.capacity:
            self.entries.popitem(last=False)
        key = token_urlsafe(32)
        self.entries[key] = (now + (ttl or self.ttl), value)
        return key

    async def get(self, key: str, *, consume: bool = False) -> T | None:
        entry = self.entries.get(key)
        if entry is None:
            return None
        expires, value = entry
        if consume or expires <= monotonic():
            self.entries.pop(key)
        return value if expires > monotonic() else None

    async def replace(self, key: str, value: T, ttl: int) -> bool:
        if await self.get(key) is None:
            return False
        self.entries[key] = (monotonic() + ttl, value)
        self.entries.move_to_end(key)
        return True


class RedisStore(Generic[T]):
    def __init__(self, client: Redis, prefix: str, ttl: int, schema: TypeAdapter[T]):
        self.client = client
        self.prefix = prefix
        self.ttl = ttl
        self.schema = schema

    async def add(self, value: T, *, ttl: int | None = None) -> str:
        token = token_urlsafe(32)
        await self.client.set(self.prefix + token, self.schema.dump_json(value), ex=ttl or self.ttl)
        return token

    async def get(self, key: str, *, consume: bool = False) -> T | None:
        if not SESSION_ID.fullmatch(key):
            return None
        key = self.prefix + key
        raw = await (self.client.getdel(key) if consume else self.client.get(key))
        return self.schema.validate_json(raw) if raw is not None else None

    async def replace(self, key: str, value: T, ttl: int) -> bool:
        # XX prevents a concurrent logout or expiry from being undone.
        return bool(await self.client.set(self.prefix + key, self.schema.dump_json(value), xx=True, ex=ttl))


class OIDCSettings(BaseModel):
    oidc_issuer: HttpUrl | None = None
    identity_issuer: HttpUrl | None = None
    oidc_client_id: str | None = None
    oidc_client_secret: SecretStr | None = None
    origin: HttpUrl | None = None
    session_redis_url: SecretStr | None = None

    @model_validator(mode="after")
    def validate_oidc(self):
        fields = (self.oidc_issuer, self.oidc_client_id, self.oidc_client_secret, self.origin)
        if any(field is not None for field in fields) and not all(fields):
            raise ValueError("OIDC requires issuer, client ID, client secret, and portal origin.")
        if self.identity_issuer and (
            not self.oidc_issuer or self.identity_issuer.path != self.oidc_issuer.path
        ):
            raise ValueError(
                "Only a verified same-realm hostname migration can retain the identity issuer."
            )
        for url in (self.oidc_issuer, self.identity_issuer, self.origin):
            if url is None:
                continue
            parts = urlsplit(str(url))
            if (
                parts.username is not None
                or parts.query
                or parts.fragment
                or (parts.scheme == "http" and parts.hostname not in LOOPBACK)
            ):
                raise ValueError("OIDC URLs must use HTTPS or loopback HTTP with no user info or query.")
        if self.origin and self.origin.path != "/":
            raise ValueError("The portal origin must contain only the scheme, host and optional port.")
        if self.origin and self.origin.host not in LOOPBACK and not self.session_redis_url:
            raise ValueError("A shared session Redis URL is required for a non-loopback portal origin.")
        if self.session_redis_url:
            try:
                RedisDsn(self.session_redis_url.get_secret_value())
            except ValidationError:
                raise ValueError("The session store URL must be a Redis DSN.") from None
        return self


class Principal(BaseModel):
    id: str
    name: str
    admin: bool
    projects: list[str] = []
    roles: dict[str, db.Role] = {}

    @classmethod
    def from_claims(cls, claims: Mapping) -> "Principal":
        subject = claims.get("sub")
        if not isinstance(subject, str) or not subject:
            raise ValueError("The identity has no subject.")
        name = next(
            (
                value
                for key in ("name", "preferred_username")
                if isinstance(value := claims.get(key), str) and value.strip()
            ),
            subject,
        )
        groups = claims.get("groups")
        paths = {group for group in groups if isinstance(group, str)} if isinstance(groups, list) else set()
        return cls(
            id=subject,
            name=name,
            admin="/platform-admin" in paths,
        )

    def can_read(self, project: str) -> bool:
        return self.admin or project in self.projects


class LoginSession(Principal):
    # Keep the principal fields readable during a rolling update. Legacy sessions
    # have no refresh token and expire on their original Redis TTL.
    refresh: str | None = Field(default=None, repr=False)
    deadline: int = 0
    refreshed: int = 0
    active: int = 0


def portal_return_path(value: str) -> str:
    # Allow only SPA routes. Exclude API endpoints, dot segments and encoded separators.
    if len(value) > 2048 or re.search(r"[\\\x00-\x20\x7f]", value) or not value.isascii():
        return "/"
    path = value.split("#", 1)[0].split("?", 1)[0]
    if not re.fullmatch(
        r"/(?:(?:projects|applications|deployments|pipelines|activity|workspaces|registries|"
        r"infrastructure|integrations|reports|users|audit)(?:/[A-Za-z0-9_-]+)*/?)?",
        path,
    ):
        return "/"
    return value


class SessionStatus(BaseModel):
    logged_out: bool = False
    status: Literal["disabled", "signed_out", "authenticated"]
    user: Principal | None = None


class Authentication:
    def __init__(self, settings: OIDCSettings):
        self.projects_file: Path | None = None
        self.memberships: db.Memberships | None = None
        self.client = None
        self.origin = ""
        self.issuer = self.oidc_issuer = ""
        self.secure = False
        self.client_id = settings.oidc_client_id
        self.redis: Redis | None = None
        self.sessions = ExpiringStore[Principal](IDLE_TTL, 2048)
        self.local_refresh = asyncio.Lock()
        self.logins: ExpiringStore[dict] | RedisStore[dict] = ExpiringStore(LOGIN_TTL, 512)
        if settings.oidc_issuer and settings.origin and settings.oidc_client_secret:
            self.origin = str(settings.origin).rstrip("/")
            self.oidc_issuer = str(settings.oidc_issuer).rstrip("/")
            # The stored owner namespace never participates in token validation.
            self.issuer = str(settings.identity_issuer or settings.oidc_issuer).rstrip("/")
            self.secure = settings.origin.scheme == "https"
            self.client = OAuth().register(
                "portal",
                client_id=self.client_id,
                client_secret=settings.oidc_client_secret.get_secret_value(),
                server_metadata_url=f"{self.oidc_issuer}/.well-known/openid-configuration",
                client_kwargs={"scope": "openid profile", "code_challenge_method": "S256", "timeout": 5},
            )
            if settings.session_redis_url:
                self.redis = Redis.from_url(
                    settings.session_redis_url.get_secret_value(),
                    socket_connect_timeout=2,
                    socket_timeout=2,
                    protocol=2,
                )
                namespace = f"{self.origin} {self.oidc_issuer} {self.client_id}"
                if self.issuer != self.oidc_issuer:
                    namespace += " " + self.issuer
                scope = sha256(namespace.encode()).hexdigest()
                self.sessions = RedisStore(
                    self.redis, f"portal:{scope}:session:", IDLE_TTL, TypeAdapter(LoginSession)
                )
                self.logins = RedisStore(self.redis, f"portal:{scope}:login:", LOGIN_TTL, TypeAdapter(dict))
        prefix = "__Host-" if self.secure else ""
        self.session_cookie = f"{prefix}portal_session"
        self.logout_cookie = f"{prefix}portal_logged_out"
        self.login_cookie = f"{prefix}portal_login"

    async def activity(self, key: str) -> bool:
        current = await self.sessions.get(key)
        if not isinstance(current, LoginSession) or not current.refresh:
            return current is not None
        if int(time()) - current.active < 30:
            return True
        if isinstance(self.sessions, RedisStore):
            # One writer across replicas. The lease expires without additional Redis ACLs.
            if not await self.redis.set(self.sessions.prefix + "renew:" + key, "1", nx=True, ex=30):
                return True
            return await self._renew(key)
        async with self.local_refresh:
            return await self._renew(key)

    async def _renew(self, key: str) -> bool:
        session = await self.sessions.get(key)
        if not session or not session.refresh:
            return False
        now = int(time())
        changes = {"active": now}
        if now - session.refreshed >= REFRESH_INTERVAL:
            try:
                async with asyncio.timeout(15):
                    metadata = await self.client.load_server_metadata()
                    if metadata.get("issuer") != self.oidc_issuer:
                        raise ValueError("Unexpected issuer")
                    token = await self.client.fetch_access_token(
                        grant_type="refresh_token", refresh_token=session.refresh
                    )
                    claims = await self.client.parse_id_token(
                        token,
                        nonce=None,
                        claims_options={"iss": {"essential": True, "value": self.oidc_issuer}},
                        leeway=30,
                    )
                    if not isinstance(claims, UserInfo) or claims.get("sub") != session.id:
                        raise ValueError("Invalid refreshed identity")
                    changes.update(Principal.from_claims(claims).model_dump())
                    refresh = token.get("refresh_token", session.refresh)
                    if not isinstance(refresh, str) or not refresh:
                        raise ValueError("Invalid refresh token")
                    changes.update(refresh=refresh, refreshed=now)
            except (TimeoutError, *OIDC_ERRORS) as exc:
                if (isinstance(exc, (ValueError, JoseError)) and not isinstance(exc, JSONDecodeError)) or (
                    isinstance(exc, OAuthError) and exc.error == "invalid_grant"
                ):
                    await self.sessions.get(key, consume=True)
                    return False
                logger.warning("OIDC renewal unavailable (%s)", type(exc).__name__)
                raise HTTPException(
                    503, "Session renewal temporarily unavailable.", headers=AUTH_HEADERS
                ) from None
        ttl = min(session.deadline, now + IDLE_TTL) - int(time())
        return ttl > 0 and await self.sessions.replace(key, session.model_copy(update=changes), ttl)

    async def user(self, request: Request) -> Principal | None:
        user = await self.sessions.get(request.cookies.get(self.session_cookie, ""))
        if user is None:
            return None
        # Discard stale Redis project claims, including sessions from before migration.
        roles = await self.memberships.roles(user.id) if self.memberships else {}
        if roles and self.projects_file:
            active = catalog.read(self.projects_file)
            roles = {k: v for k, v in roles.items() if k in active}
        return Principal(id=user.id, name=user.name, admin=user.admin, projects=sorted(roles), roles=roles)

    async def require_user(self, request: Request) -> Principal | None:
        user = await self.user(request)
        if self.client is not None and user is None:
            raise HTTPException(401, "Sign in to continue.", headers=AUTH_HEADERS)
        return user

    def set_cookie(self, response: Response, name: str, value: str, ttl: int, *, same_site: str):
        response.set_cookie(name, value, max_age=ttl, secure=self.secure, httponly=True, samesite=same_site)

    def clear_cookie(self, response: Response, name: str, *, same_site: str):
        self.set_cookie(response, name, "", 0, same_site=same_site)

    def router(self) -> APIRouter:
        router = APIRouter(prefix=AUTH_PATH)

        @router.get("/session")
        async def session(request: Request, response: Response) -> SessionStatus:
            response.headers.update(AUTH_HEADERS)
            if self.client is None:
                return SessionStatus(status="disabled")
            user = await self.user(request)
            return SessionStatus(
                status="authenticated" if user else "signed_out",
                user=user,
                logged_out=user is None and bool(request.cookies.get(self.logout_cookie)),
            )

        @router.post("/activity", include_in_schema=False)
        async def activity(request: Request):
            if not self.client or request.headers.get("origin") != self.origin:
                raise HTTPException(403, headers=AUTH_HEADERS)
            if not await self.activity(request.cookies.get(self.session_cookie, "")):
                raise HTTPException(401, "Sign in to continue.", headers=AUTH_HEADERS)
            return Response(status_code=204, headers=AUTH_HEADERS)

        @router.get("/login", include_in_schema=False)
        async def login(request: Request) -> Response:
            if self.client is None:
                raise HTTPException(404, "Sign-in is disabled.", headers=AUTH_HEADERS)
            if request.query_params.get("auto") == "1" and request.cookies.get(self.logout_cookie):
                return RedirectResponse("/", status_code=303, headers=AUTH_HEADERS)
            target = portal_return_path(request.query_params.get("returnTo", "/"))
            request.scope["session"] = {"return_to": target}
            service = request.query_params.get("service", "")
            if re.fullmatch(r"[a-z][a-z0-9-]{0,61}[a-z0-9](?:\.dev)?", service):
                request.scope["session"]["service"] = service
            try:
                metadata = await self.client.load_server_metadata()
                if metadata.get("issuer") != self.oidc_issuer:
                    raise ValueError("The configured issuer does not match OIDC discovery.")
                response = await self.client.authorize_redirect(
                    request, self.origin + CALLBACK_PATH, max_age=SESSION_TTL
                )
            except OIDC_ERRORS as exc:
                logger.warning("OIDC sign-in unavailable (%s)", type(exc).__name__)
                query = urlencode({"auth": "unavailable", "returnTo": target})
                return RedirectResponse(f"/?{query}", status_code=303, headers=AUTH_HEADERS)
            await self.logins.get(request.cookies.get(self.login_cookie, ""), consume=True)
            self.set_cookie(
                response,
                self.login_cookie,
                await self.logins.add(request.session),
                LOGIN_TTL,
                same_site="lax",
            )
            response.headers.update(AUTH_HEADERS)
            return response

        @router.get("/callback", include_in_schema=False)
        async def callback(request: Request) -> Response:
            if self.client is None:
                raise HTTPException(404, "Sign-in is disabled.", headers=AUTH_HEADERS)
            pending = await self.logins.get(request.cookies.get(self.login_cookie, ""), consume=True)
            response = RedirectResponse("/?auth=failed", status_code=303, headers=AUTH_HEADERS)
            self.clear_cookie(response, self.login_cookie, same_site="lax")
            if pending is None:
                return response
            target = pending.get("return_to", "/")
            if target != "/":
                response.headers["Location"] += "&" + urlencode({"returnTo": target})
            request.scope["session"] = pending
            try:
                metadata = await self.client.load_server_metadata()
                if metadata.get("issuer") != self.oidc_issuer:
                    raise ValueError("The configured issuer does not match OIDC discovery.")
                token = await self.client.authorize_access_token(
                    request,
                    claims_options={"iss": {"essential": True, "value": self.oidc_issuer}},
                    leeway=30,
                )
                claims = token.get("userinfo")
                if not isinstance(claims, UserInfo):
                    raise ValueError("The provider did not return a verified ID token.")
                refresh = token.get("refresh_token")
                if not isinstance(refresh, str) or not refresh:
                    raise ValueError("Missing OIDC refresh token")
                now = int(time())
                # Login requests from older replicas did not request max_age.
                authenticated = claims.get("auth_time", now if "return_to" not in pending else None)
                if type(authenticated) is not int or not now - SESSION_TTL < authenticated <= now + 30:
                    raise ValueError("Invalid OIDC authentication time")
                principal = LoginSession(
                    **Principal.from_claims(claims).model_dump(),
                    refresh=refresh,
                    active=now,
                    refreshed=now,
                    deadline=min(authenticated, now) + SESSION_TTL,
                )
                if self.memberships:
                    username = claims.get("preferred_username")
                    if not isinstance(username, str) or not username.strip():
                        raise ValueError("Missing OIDC username")
                    await self.memberships.login(principal.id, username)
            except OIDC_ERRORS as exc:
                logger.info("OIDC callback rejected (%s)", type(exc).__name__)
                return response
            await self.sessions.get(request.cookies.get(self.session_cookie, ""), consume=True)
            self.set_cookie(
                response,
                self.session_cookie,
                await self.sessions.add(principal, ttl=min(IDLE_TTL, principal.deadline - now)),
                principal.deadline - now,
                same_site="lax",
            )
            self.clear_cookie(response, self.logout_cookie, same_site="lax")
            service = pending.get("service")
            response.headers["Location"] = f"/api/v1/service-login/{service}" if service else target
            return response

        @router.post("/logout")
        async def logout(request: Request, response: Response) -> dict[str, str]:
            if self.client is None or request.headers.get("origin") != self.origin:
                raise HTTPException(403, "Invalid sign-out request.", headers=AUTH_HEADERS)
            user = await self.sessions.get(request.cookies.get(self.session_cookie, ""), consume=True)
            await self.logins.get(request.cookies.get(self.login_cookie, ""), consume=True)
            self.set_cookie(response, self.logout_cookie, "1", SESSION_TTL, same_site="lax")
            self.clear_cookie(response, self.session_cookie, same_site="lax")
            self.clear_cookie(response, self.login_cookie, same_site="lax")
            response.headers.update(AUTH_HEADERS)
            if user is None:
                return {"logout_url": "/"}
            try:
                metadata = await self.client.load_server_metadata()
            except OIDC_ERRORS as exc:
                logger.warning("OIDC provider sign-out unavailable (%s)", type(exc).__name__)
                return {"logout_url": "/"}
            endpoint = metadata.get("end_session_endpoint")
            if endpoint and metadata.get("issuer") == self.oidc_issuer:
                query = urlencode(
                    {"client_id": self.client_id, "post_logout_redirect_uri": self.origin + "/"}
                )
                return {"logout_url": f"{endpoint}?{query}"}
            return {"logout_url": "/"}

        return router
