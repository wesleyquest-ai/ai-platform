"""Streaming transport shared by the two isolated host routers."""

import asyncio
import re

import aiohttp
from fastapi import HTTPException
from fastapi.responses import Response, StreamingResponse

ACTIVITY_JS = """
(() => {
  let next = 0;
  function notify(event) {
    if (!event.isTrusted || document.hidden || Date.now() < next) return;
    next = Date.now() + 60000;
    fetch("/_portal/activity", {method:"POST", mode:"same-origin"}).catch(() => {});
  }
  for (const event of ["keydown", "pointerdown", "wheel", "touchstart"]) {
    window.addEventListener(event, notify, {capture:true, passive:true});
  }
})();
"""


def activity_script():
    return Response(ACTIVITY_JS, media_type="text/javascript", headers={"Cache-Control": "no-store"})


async def editor_html(content):
    # Only touch the IDE shell. Keep the original CSP and stream all remaining bytes.
    try:
        head = await content.readexactly(16384)
    except asyncio.IncompleteReadError as exc:
        head = exc.partial
    # The workbench embeds a potentially large configuration before </head>.
    # Reuse its script nonce when required by the existing CSP.
    match = re.search(rb'<script\s+nonce="([a-zA-Z0-9_+/=-]+)"', head, re.IGNORECASE)
    nonce = b' nonce="' + match[1] + b'"' if match else b""
    script = b'<script defer src="/_portal/activity.js"' + nonce + b"></script>"
    return re.sub(rb"<head\s*>", lambda m: m[0] + script, head, count=1, flags=re.IGNORECASE)


async def forward_http(request, address, headers, extra_headers=frozenset(), *, editor_shell=False):
    session = aiohttp.ClientSession(auto_decompress=False, timeout=aiohttp.ClientTimeout(total=120))
    try:
        resp = await session.request(
            request.method,
            "http://" + address,
            headers=headers,
            data=request.stream() if request.method not in ("GET", "HEAD") else None,
            allow_redirects=False,
        )
    except BaseException:
        await session.close()
        raise

    async def stream():
        try:
            if (
                editor_shell
                and resp.status == 200
                and resp.content_type == "text/html"
                and resp.headers.get("Content-Encoding", "identity") == "identity"
            ):
                yield await editor_html(resp.content)
            async for part in resp.content.iter_chunked(65536):
                yield part
        finally:
            await session.close()

    allowed = extra_headers | {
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


async def forward_socket(ws, address, headers, check_access):
    async def reject_redirect(*_):
        raise HTTPException(502, "Unexpected WebSocket redirect.")

    trace = aiohttp.TraceConfig()
    trace.on_request_redirect.append(reject_redirect)
    async with aiohttp.ClientSession(trace_configs=[trace]) as session:
        async with session.ws_connect(
            "ws://" + address,
            headers=headers,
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
