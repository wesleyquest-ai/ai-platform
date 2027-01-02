"""Follow one opt-in development tag. GitOps remains the source of deployed digests."""

import asyncio
import logging

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from ..catalog import ProjectId
from ..core.auth import Principal
from ..integrations import registry
from ..services import releases
from ..services.service_operations import track
from .dependencies import Context

log = logging.getLogger(__name__)


class Rule(BaseModel):
    model_config = ConfigDict(extra="forbid")
    tag: str | None = Field(pattern=f"^{registry.TAG}$")
    uid: str
    generation: str | None


async def resolve(ctx, project, repo, tag):
    async with registry.connection(ctx.settings, project + "-dev", repo) as client:
        return await registry.digest(client, tag)


def router(ctx: Context):
    api = APIRouter(prefix="/projects/{project}/services/dev/{name}/delivery")
    Viewer = ctx.viewer

    async def config(user, project, name, edit=None):
        releases.authorize(ctx, user, project, "dev")
        if not user.admin and user.roles.get(project) != "owner":
            raise HTTPException(403, "Project owner required.")
        if not releases.valid_name(project, "dev", name):
            raise HTTPException(422, "Invalid service.")
        auth = ctx.auth
        key = (auth.issuer, project, name)
        plan = await releases.release(ctx, user, project, "dev", name) if edit and edit.tag else None
        async with releases.upstream(), auth.memberships.pool.connection() as conn:
            if edit:
                await releases.guard(conn, auth, user, project)
            _, uid, _, auto, row = await asyncio.to_thread(
                releases.snapshot, ctx.settings, project, "dev", name
            )
            if not row["managed"]:
                raise HTTPException(403, "Only Portal services can use automatic delivery.")
            saved = await (
                await conn.execute(
                    """SELECT tag,generation,repository,observed,checked_at,status
                FROM development_delivery WHERE issuer=%s AND project=%s AND service=%s AND uid=%s""",
                    (*key, uid),
                )
            ).fetchone()
            if not edit:
                return {"uid": uid, "rule": saved}
            if edit.uid != uid or edit.generation != (str(saved["generation"]) if saved else None):
                raise HTTPException(409, "Delivery settings changed. Refresh and retry.")
            if not edit.tag:
                await conn.execute(
                    "DELETE FROM development_delivery WHERE issuer=%s AND project=%s AND service=%s", key
                )
                return {"enabled": False}
            if not auto or not releases.automatic_target_ready(row) or row["health"] != "Healthy":
                raise HTTPException(409, "Wait for a healthy development service with automatic sync.")
            if plan["uid"] != uid:
                raise HTTPException(409, "Service changed. Refresh and retry.")
            repo = plan["repository"]
            observed = await resolve(ctx, project, repo, edit.tag)
            await conn.execute(
                """INSERT INTO development_delivery
              (issuer,project,service,uid,repository,tag,configured_by,observed,status)
              VALUES (%s,%s,%s,%s,%s,%s,%s,%s,'Watching')
              ON CONFLICT (issuer,project,service) DO UPDATE SET uid=excluded.uid,
              repository=excluded.repository,tag=excluded.tag,configured_by=excluded.configured_by,
              observed=excluded.observed, generation=excluded.generation,checked_at=excluded.checked_at,
              due=excluded.due,status=excluded.status""",
                (*key, uid, repo, edit.tag, user.id, observed),
            )
            return {"enabled": True}

    @api.get("")
    async def get(project: ProjectId, name: str, user: Viewer):
        return await config(user, project, name)

    @api.post("")
    async def save(project: ProjectId, name: str, user: Viewer, request: Request, edit: Rule):
        if not ctx.auth.origin or request.headers.get("origin") != ctx.auth.origin:
            raise HTTPException(403, "Invalid request origin.")
        return await config(user, project, name, edit)

    return api


async def follow(ctx, rule):
    project, name = rule["project"], rule["service"]
    actor = Principal(
        id="portal:development-delivery",
        name="Auto deploy · " + rule["tag"],
        admin=False,
        projects=[project],
        roles={project: "developer"},
    )
    releases.authorize(ctx, actor, project, "dev")
    _, uid, _, auto, row = await asyncio.to_thread(releases.snapshot, ctx.settings, project, "dev", name)
    if uid != rule["uid"] or not row["managed"] or not auto:
        return "Service changed. Reconfigure delivery.", None
    if not releases.automatic_target_ready(row):
        return "Waiting for deployment or sync to settle", None
    target = await resolve(ctx, project, rule["repository"], rule["tag"])
    if target == rule["observed"]:
        if row["health"] == "Degraded":
            return "Degraded · waiting for a new digest or manual rollback", target
        return "Watching", target
    plan = await releases.release(ctx, actor, project, "dev", name)
    if plan["uid"] != uid or plan["repository"] != rule["repository"]:
        return "Repository changed. Reconfigure delivery.", None
    if target == plan["current"]:
        return "Already deployed", target
    change = releases.Change(
        head=plan["head"], uid=uid, current=plan["current"], target=target, action="deploy", tag=rule["tag"]
    )
    await track(
        ctx,
        actor,
        project,
        "dev",
        name,
        "deploy",
        dict(uid=uid, digest=target, previous=change.current),
        lambda: releases.release(ctx, actor, project, "dev", name, change, automation=rule),
    )
    return "Submitted", target


async def tick(ctx):
    store = ctx.auth.memberships
    async with store.pool.connection() as conn:
        rule = await (
            await conn.execute(
                """UPDATE development_delivery SET due=now()+interval '1 minute'
          WHERE generation=(SELECT generation FROM development_delivery WHERE issuer=%s AND due<=now()
          ORDER BY due LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *""",
                (store.issuer,),
            )
        ).fetchone()
    if not rule:
        return False
    try:
        status, observed = await follow(ctx, rule)
    except Exception as exc:
        log.warning(
            "Development delivery deferred for %s/%s (%s)",
            rule["project"],
            rule["service"],
            type(exc).__name__,
        )
        status = "Check registry and deployment"
        if isinstance(exc, HTTPException):
            status += f" (HTTP {exc.status_code})"
        observed = None
    async with store.pool.connection() as conn:
        await conn.execute(
            """UPDATE development_delivery SET checked_at=now(),status=%s,
            observed=coalesce(%s,observed) WHERE generation=%s""",
            (status, observed, rule["generation"]),
        )
    return True


async def worker(ctx):
    while True:
        try:
            if await tick(ctx):
                continue
        except Exception as exc:
            log.warning("Delivery queue unavailable (%s)", type(exc).__name__)
        await asyncio.sleep(10)
