"""HTTPS app hosts. Resolve targets only from live Portal-managed deployments."""

import asyncio
import logging
import re
from secrets import token_urlsafe
from time import monotonic, time
from urllib.parse import parse_qs

import aiohttp
from fastapi import FastAPI, HTTPException, Request, WebSocket
from fastapi.responses import HTMLResponse, RedirectResponse, Response
from kubernetes import client
from pydantic import TypeAdapter
from redis.exceptions import RedisError
from starlette.routing import Host

from ..core.auth import AUTH_HEADERS, AUTH_PATH, SESSION_TTL, RedisStore
from ..integrations import deployments as d
from ..integrations.kubernetes import _core_api, _pages
from .forward import activity_script, forward_http, forward_socket

COOKIE = "__Host-service"
HEADERS = {
    "accept",
    "accept-language",
    "authorization",
    "content-type",
    "range",
    "if-none-match",
    "if-modified-since",
    "origin",
    "access-control-request-headers",
    "access-control-request-method",
}
RESPONSES = {
    "etag",
    "www-authenticate",
    "access-control-allow-origin",
    "access-control-allow-methods",
    "access-control-allow-headers",
    "access-control-expose-headers",
    "retry-after",
    "allow",
}


def routes(ctx):
    settings = ctx.settings
    projects = ctx.definitions()
    result = {}
    with _core_api(settings.kubernetes_mode, settings.kubeconfig) as api:
        groups = {}
        for app in d.applications(api):
            meta = app["metadata"]
            row = d.service(app, projects, settings.gitops_web_url)
            if not row or not row["managed"] or meta.get("deletionTimestamp"):
                continue
            if row["environment"] == "prod" and not projects[row["project"]].production:
                continue
            if not re.fullmatch(r"project-[a-z0-9-]{1,55}", row["application"]):
                continue
            groups.setdefault(row["namespace"], {})[row["service"]] = (row, meta["uid"])
        apps = client.AppsV1Api(api.api_client)
        for ns, entries in groups.items():
            try:
                services = {s.metadata.name: s for s in _pages(api.list_namespaced_service, ns)}
                for dep in _pages(apps.list_namespaced_deployment, ns):
                    name = dep.metadata.name
                    if name not in entries or name not in services or dep.metadata.deletion_timestamp:
                        continue
                    row, uid = entries[name]
                    mode = d.exposure(dep)
                    if mode not in ("public", "authenticated"):
                        continue
                    endpoint = d.internal_endpoint(services[name], dep, row)
                    if not endpoint or not 1024 <= endpoint["port"] <= 65535:
                        continue
                    result[row["application"]] = dict(
                        mode=mode,
                        project=row["project"],
                        uid=uid,
                        address=f"{name}.{ns}.svc:{endpoint['port']}",
                    )
            except client.ApiException as exc:
                logging.getLogger(__name__).warning("Endpoint lookup failed for %s (%s)", ns, exc.status)
    return result


def address(conn, route):
    path = conn.scope["raw_path"].decode("ascii").lstrip("/")
    query = conn.scope["query_string"].decode("ascii")
    return route["address"] + "/" + path + ("?" + query if query else "")


def headers(conn):
    # Do not forward browser cookies, proxy headers, or client-supplied identity.
    return {
        **{k: v for k, v in conn.headers.items() if k in HEADERS},
        "Host": conn.url.hostname,
        "X-Forwarded-Proto": "https",
        "Accept-Encoding": "identity",
    }


def bucket(uid, minute):
    return f"portal:http:{uid}:{minute}"


async def count_request(redis, uid, status):
    if redis is None:
        return
    key = bucket(uid, int(time() // 60))
    try:
        async with asyncio.timeout(0.2), redis.pipeline(transaction=True) as pipe:
            pipe.hincrby(key, "requests", 1)
            if status >= 500:
                pipe.hincrby(key, "errors", 1)
            pipe.expire(key, 420)
            await pipe.execute()
    except (RedisError, TimeoutError):
        pass  # Telemetry must not prevent forwarding.


async def traffic(redis, uid):
    if redis is None or not uid:
        return None
    minute = int(time() // 60)
    try:
        async with asyncio.timeout(1), redis.pipeline(transaction=False) as pipe:
            for i in range(1, 6):
                pipe.hmget(bucket(uid, minute - i), ["requests", "errors"])
            rows = await pipe.execute()
        return {
            "requests": sum(int(n or 0) for n, _ in rows),
            "errors": sum(int(n or 0) for _, n in rows),
            "end": minute * 60,
        }
    except (RedisError, TimeoutError, ValueError):
        return None


def install(app, public, ctx):
    domain = ctx.settings.apps_domain
    if not domain:
        return
    auth = ctx.auth
    gateway = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    prefix = f"portal:services:{domain}:"
    tickets = RedisStore(auth.redis, prefix + "ticket:", 60, TypeAdapter(dict))
    sessions = RedisStore(auth.redis, prefix + "session:", SESSION_TTL, TypeAdapter(dict))
    lock = asyncio.Lock()
    index = {}
    expires = 0

    async def lookup(name):
        nonlocal index, expires
        async with lock:
            if monotonic() >= expires:
                try:
                    index = await asyncio.to_thread(routes, ctx)
                except Exception as exc:
                    logging.getLogger(__name__).warning(
                        "Endpoint catalog unavailable (%s)", type(exc).__name__
                    )
                    index = None
                expires = monotonic() + 3
        if index is None:
            raise HTTPException(503)
        if name in index:
            return index[name]
        env = "dev" if name.endswith(".dev") else "prod"
        application = f"project-{name.removesuffix('.dev')}-{env}"
        if application not in index or d.service_host(application) != name:
            raise HTTPException(404)
        return index[application]

    async def permitted(grant, name, route):
        if not grant or grant["name"] != name or grant["uid"] != route["uid"]:
            return False
        user = await auth.sessions.get(grant["session"])
        return bool(user and (user.admin or route["project"] in await auth.memberships.roles(user.id)))

    @public.get("/service-login/{name}", include_in_schema=False)
    async def login(request: Request, name: str):
        route = await lookup(name)
        if route["mode"] != "authenticated" or not auth.client:
            raise HTTPException(404)
        user = await auth.user(request)
        if not user:
            return RedirectResponse(f"{AUTH_PATH}/login?service={name}", 303, headers=AUTH_HEADERS)
        if not user.can_read(route["project"]):
            raise HTTPException(403, "Project membership required.")
        ticket = await tickets.add(
            dict(name=name, uid=route["uid"], session=request.cookies[auth.session_cookie])
        )
        origin = f"https://{name}.{domain}"
        nonce = token_urlsafe(16)
        return HTMLResponse(
            f'<form method="post" action="{origin}/_portal/session">'
            f'<input type="hidden" name="ticket" value="{ticket}"></form>'
            f'<script nonce="{nonce}">document.forms[0].submit()</script>',
            headers={
                "Cache-Control": "no-store",
                "Referrer-Policy": "origin",
                "Content-Security-Policy": f"default-src 'none'; script-src 'nonce-{nonce}'; "
                f"frame-ancestors 'none'; base-uri 'none'; form-action {origin}",
            },
        )

    @gateway.post("/_portal/session")
    async def redeem(request: Request):
        name = request.path_params["service"]
        route = await lookup(name)
        if (
            request.headers.get("origin") != auth.origin
            or route["mode"] != "authenticated"
            or request.headers.get("content-type") != "application/x-www-form-urlencoded"
        ):
            raise HTTPException(403)
        if not re.fullmatch(r"[1-9][0-9]?", request.headers.get("content-length", "")):
            raise HTTPException(400)
        try:
            fields = parse_qs((await request.body()).decode(), max_num_fields=1)
        except ValueError as exc:
            raise HTTPException(400) from exc
        grant = await tickets.get(fields.get("ticket", [""])[0], consume=True)
        if not await permitted(grant, name, route):
            raise HTTPException(403)
        response = RedirectResponse("/", 303, headers=AUTH_HEADERS)
        response.set_cookie(
            COOKIE,
            await sessions.add(grant),
            secure=True,
            httponly=True,
            samesite="lax",
            max_age=SESSION_TTL,
        )
        return response

    async def authorized(conn, name, route):
        if route["mode"] == "public":
            return True
        origin = conn.headers.get("origin")
        if (
            origin or conn.scope.get("method") not in ("GET", "HEAD")
        ) and origin != "https://" + conn.url.hostname:
            return False
        return await permitted(await sessions.get(conn.cookies.get(COOKIE, "")), name, route)

    @gateway.api_route("/_portal/activity.js", methods=["GET"])
    async def script(request: Request):
        route = await lookup(request.path_params["service"])
        if route["mode"] != "authenticated":
            return await proxy(request)
        return activity_script()

    @gateway.post("/_portal/activity")
    async def activity(request: Request):
        name = request.path_params["service"]
        route = await lookup(name)
        if route["mode"] != "authenticated":
            return await proxy(request)
        if request.headers.get("origin") != "https://" + request.url.hostname:
            raise HTTPException(403)
        grant = await sessions.get(request.cookies.get(COOKIE, ""))
        if not await permitted(grant, name, route) or not await auth.activity(grant["session"]):
            raise HTTPException(403)
        return Response(status_code=204)

    @gateway.api_route("/{path:path}", methods=["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"])
    async def proxy(request: Request):
        name = request.path_params["service"]
        route = await lookup(name)
        if not await authorized(request, name, route):
            if (
                request.method == "GET"
                and "text/html" in request.headers.get("accept", "")
                and not request.headers.get("origin")
            ):
                return RedirectResponse(
                    auth.origin + "/api/v1/service-login/" + name, 303, headers=AUTH_HEADERS
                )
            raise HTTPException(401, "Sign in through Portal.")
        if route["mode"] == "authenticated" and request.headers.get("sec-fetch-user") == "?1":
            grant = await sessions.get(request.cookies.get(COOKIE, ""))
            if not grant or not await auth.activity(grant["session"]):
                raise HTTPException(401, "Sign in through Portal.")
        try:
            response = await forward_http(request, address(request, route), headers(request), RESPONSES)
        except (aiohttp.ClientError, TimeoutError) as exc:
            await count_request(auth.redis, route["uid"], 502)
            raise HTTPException(502, "Service unavailable.") from exc
        await count_request(auth.redis, route["uid"], response.status_code)
        return response

    @gateway.websocket("/{path:path}")
    async def socket(ws: WebSocket):
        name = ws.path_params["service"]
        route = await lookup(name)

        async def allowed(stage):
            return await lookup(name) == route and await authorized(ws, name, route)

        if not await allowed("handshake"):
            await ws.close()
            return
        await forward_socket(ws, address(ws, route), headers(ws), allowed)

    app.router.routes.insert(0, Host("{service}." + domain, app=gateway))
