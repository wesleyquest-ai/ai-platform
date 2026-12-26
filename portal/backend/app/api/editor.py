"""Separate HTTPS origins for untrusted IDE content. Never proxy Portal credentials."""

import asyncio
import logging
from urllib.parse import parse_qs
from uuid import UUID

import aiohttp
from fastapi import APIRouter, FastAPI, HTTPException, Query, Request, WebSocket
from fastapi.responses import RedirectResponse, StreamingResponse
from pydantic import TypeAdapter
from starlette.concurrency import run_in_threadpool
from starlette.routing import Host

from ..auth import SESSION_TTL, RedisStore
from ..catalog import ProjectId
from ..integrations.workspaces import HOME_PATH, identity
from ..project_renderer import development_namespace
from .workspaces import ROLES, connect

logger = logging.getLogger(__name__)
COOKIE = "__Host-workspace"
HEADERS = {"accept", "accept-language", "content-type", "range", "if-none-match", "if-modified-since"}


def target(conn, grant):
    ns = development_namespace(grant["project"])
    # Authority derives exclusively from a validated server-side grant.
    return (
        f"{grant['name']}.{ns}.svc:8080"
        + "/"
        + conn.scope["raw_path"].decode("ascii").lstrip("/")
        + ("?" + conn.url.query if conn.url.query else "")
    )


def install(app: FastAPI, api: APIRouter, ctx):
    domain = ctx.settings.workspace_domain
    if not ctx.settings.workspace_enabled:
        return
    auth = ctx.auth
    editor = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    prefix = f"portal:workspace:{domain}:"
    tickets = RedisStore(auth.redis, prefix + "ticket:", 60, TypeAdapter(dict))
    sessions = RedisStore(auth.redis, prefix + "session:", SESSION_TTL, TypeAdapter(dict))
    Viewer = ctx.viewer

    def ready(project, name, user):
        with connect(ctx, project, identity(auth.issuer, user.id)) as ws:
            dep = ws.deployment(ws.require(name))
            if not dep or dep.metadata.deletion_timestamp or not dep.status.ready_replicas:
                raise HTTPException(409, "Workspace is not ready.")
            return dep.metadata.uid

    @api.post("/projects/{project}/workspaces/ws-{uid}/access/open")
    async def launch(
        project: ProjectId,
        uid: UUID,
        user: Viewer,
        request: Request,
        port: int | None = Query(None, ge=1, le=65535),
    ):
        if (
            not user
            or user.roles.get(project) not in ROLES
            or not ctx.settings.workspace_enabled
            or project not in ctx.definitions()
            or request.headers.get("origin") != auth.origin
        ):
            raise HTTPException(403)
        if port == 8080:
            raise HTTPException(422, "Port 8080 is reserved for the IDE.")
        name = f"ws-{uid}"
        deployment = await run_in_threadpool(ready, project, name, user)
        ticket = await tickets.add(
            {
                "project": project,
                "name": name,
                "deployment": deployment,
                "port": port,
                "session": request.cookies[auth.session_cookie],
            }
        )
        return {"url": f"https://{name}.{domain}/_launch", "ticket": ticket}

    async def denial_reason(conn, grant):
        if not grant:
            return "grant_missing_or_expired"
        if conn.url.hostname != grant["name"] + "." + domain:
            return "host_mismatch"
        project = grant["project"]
        user = await auth.sessions.get(grant["session"])
        if not user:
            return "portal_session_missing_or_expired"
        if not ctx.settings.workspace_enabled or project not in ctx.definitions():
            return "project_unavailable"
        if (await auth.memberships.roles(user.id)).get(project) not in ROLES:
            return "role_denied"
        if await run_in_threadpool(ready, project, grant["name"], user) != grant["deployment"]:
            return "deployment_changed"
        return None

    @editor.post("/_launch")
    async def redeem(request: Request):
        if request.headers.get("origin") != auth.origin:
            raise HTTPException(403)
        if request.headers.get("content-type") != "application/x-www-form-urlencoded":
            raise HTTPException(400)
        try:
            fields = parse_qs((await request.body()).decode(), max_num_fields=2)
        except ValueError as exc:
            raise HTTPException(400) from exc
        grant = await tickets.get(fields.get("ticket", [""])[0], consume=True)
        if await denial_reason(request, grant):
            raise HTTPException(403)
        port = grant.pop("port", None)
        response = RedirectResponse(
            f"/proxy/{port}/" if port else f"/?folder={HOME_PATH}",
            303,
            headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"},
        )
        response.set_cookie(
            COOKIE,
            await sessions.add(grant),
            secure=True,
            httponly=True,
            samesite="lax",
            max_age=SESSION_TTL,
        )
        return response

    def same_origin(conn):
        return conn.headers.get("origin") == "https://" + conn.url.hostname

    @editor.api_route("/{path:path}", methods=["GET", "HEAD", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"])
    async def proxy(request: Request):
        if (request.method not in ("GET", "HEAD") or "origin" in request.headers) and not same_origin(
            request
        ):
            raise HTTPException(403)
        grant = await sessions.get(request.cookies.get(COOKIE, ""))
        if await denial_reason(request, grant):
            raise HTTPException(403, "Open the workspace from Portal.")
        headers = {k: v for k, v in request.headers.items() if k in HEADERS}
        headers.update(
            {"Host": request.url.hostname, "X-Forwarded-Proto": "https", "Accept-Encoding": "identity"}
        )
        session = aiohttp.ClientSession(auto_decompress=False, timeout=aiohttp.ClientTimeout(total=120))
        try:
            resp = await session.request(
                request.method,
                "http://" + target(request, grant),
                headers=headers,
                data=request.stream() if request.method not in ("GET", "HEAD") else None,
                allow_redirects=False,
            )
        except BaseException:
            await session.close()
            raise

        async def stream():
            try:
                async for part in resp.content.iter_chunked(65536):
                    yield part
            finally:
                await session.close()

        allowed = {
            "content-type",
            "content-encoding",
            "content-range",
            "content-disposition",
            "location",
            "content-security-policy",
            "cross-origin-opener-policy",
            "cross-origin-embedder-policy",
        }
        output = {k: v for k, v in resp.headers.items() if k.lower() in allowed}
        output.update(
            {"Cache-Control": "no-store", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer"}
        )
        return StreamingResponse(stream(), status_code=resp.status, headers=output)

    @editor.websocket("/{path:path}")
    async def socket(ws: WebSocket):
        key = ws.cookies.get(COOKIE, "")

        async def check_access(stage):
            try:
                if not same_origin(ws):
                    reason = "origin_mismatch"
                elif not key:
                    reason = "cookie_missing"
                else:
                    grant = await sessions.get(key)
                    reason = await denial_reason(ws, grant)
                    if not reason:
                        return grant
            except HTTPException as exc:
                reason = f"workspace_http_{exc.status_code}"
            except Exception as exc:
                # Never include cookies, query strings or exception payloads.
                reason = f"check_failed_{type(exc).__name__}"
            logger.warning("Workspace WebSocket denied stage=%s reason=%s", stage, reason)
            return None

        grant = await check_access("handshake")
        if not grant:
            await ws.close()
            return

        async def reject_redirect(*_):
            raise HTTPException(502, "Unexpected editor redirect.")

        trace = aiohttp.TraceConfig()
        trace.on_request_redirect.append(reject_redirect)
        async with aiohttp.ClientSession(trace_configs=[trace]) as session:
            async with session.ws_connect(
                "ws://" + target(ws, grant),
                headers={"Host": ws.url.hostname},
                protocols=ws.scope["subprotocols"],
                max_msg_size=16 * 1024 * 1024,
            ) as upstream:
                await ws.accept(subprotocol=upstream.protocol)

                async def send():
                    while True:
                        msg = await ws.receive()
                        if msg["type"] == "websocket.disconnect":
                            return
                        if msg.get("bytes") is not None:
                            await upstream.send_bytes(msg["bytes"])
                        else:
                            await upstream.send_str(msg["text"])

                async def receive():
                    async for msg in upstream:
                        if msg.type == aiohttp.WSMsgType.BINARY:
                            await ws.send_bytes(msg.data)
                        elif msg.type == aiohttp.WSMsgType.TEXT:
                            await ws.send_text(msg.data)

                async def guard():
                    while True:
                        await asyncio.sleep(15)
                        if not await check_access("recheck"):
                            return

                tasks = [asyncio.create_task(coro()) for coro in (send, receive, guard)]
                try:
                    await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
                finally:
                    for task in tasks:
                        task.cancel()
                    await asyncio.gather(*tasks, return_exceptions=True)
                    if ws.client_state.name == "CONNECTED":
                        await ws.close()

    app.router.routes.insert(0, Host("{workspace}." + domain, app=editor))
