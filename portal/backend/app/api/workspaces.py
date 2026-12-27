"""Project-scoped, owner-only management and one-use browser handoff."""

from contextlib import asynccontextmanager, contextmanager
from typing import Annotated, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from kubernetes.client.exceptions import ApiException
from kubernetes.config import ConfigException
from psycopg.types.json import Jsonb
from starlette.concurrency import run_in_threadpool
from urllib3.exceptions import HTTPError

from ..catalog import ProjectId
from ..integrations.kubernetes import _core_api
from ..integrations.workspaces import SPEC, Options, SettingsEdit, Workspaces, identity
from ..services.allocation import workspace_fit
from .dependencies import Context

ROLES = {"owner", "developer"}


@contextmanager
def connect(ctx, project, owner):
    s = ctx.settings
    try:
        with _core_api(s.kubernetes_mode, s.kubeconfig) as api:
            yield Workspaces(
                api,
                project,
                owner,
                s.workspace_images,
                s.workspace_pull_secret,
                s.workspace_egress,
                s.workspace_architecture,
                s.workspace_image_notes,
            )
    except ApiException as exc:
        if exc.status in (409, 422):
            raise HTTPException(409, "Resource conflict. Refresh the workspace list.") from exc
        raise HTTPException(503, "Check workspace permissions, project quotas and storage.") from exc
    except (HTTPError, ConfigException, OSError) as exc:
        raise HTTPException(503, "Workspace cluster unavailable.") from exc


@asynccontextmanager
async def record_request(db, user, project, action, name, workspace_id=None):
    oid = uuid4()
    target = {"name": name, "id": workspace_id, "operation_id": oid}
    async with db.pool.connection() as conn:
        await conn.execute(
            """INSERT INTO workspace_operations
            (id,issuer,actor,username,project,action,workspace,workspace_id)
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s)""",
            (oid, db.issuer, user.id, user.name, project, action, name, workspace_id),
        )
    failure = "Request interrupted. Check Workspaces before retrying."
    try:
        yield target
        failure = None
    except HTTPException as exc:
        failure = f"Request failed (HTTP {exc.status_code}). Check workspace status before retrying."
        raise
    finally:
        async with db.pool.connection() as conn:
            await conn.execute(
                """UPDATE workspace_operations SET phase=%s,updated_at=clock_timestamp(),check_after=now(),
                   workspace=%s,workspace_id=%s,failure=%s,changes=%s WHERE issuer=%s AND id=%s""",
                (
                    "failed" if failure else ("verified" if action == "configure" else "verify"),
                    target["name"],
                    target["id"],
                    failure,
                    Jsonb(target.get("changes", {})),
                    db.issuer,
                    oid,
                ),
            )


def router(ctx: Context):
    api = APIRouter(prefix="/projects/{project_id}/workspaces")
    Viewer = ctx.viewer

    def require(project_id: ProjectId, user: Viewer, request: Request):
        if not user or user.roles.get(project_id) not in ROLES:
            raise HTTPException(403, "Project developer or owner required.")
        if not ctx.settings.workspace_enabled or project_id not in ctx.definitions():
            raise HTTPException(404, "Native workspaces are disabled.")
        if request.method != "GET" and request.headers.get("origin") != ctx.auth.origin:
            raise HTTPException(403, "Invalid request origin.")
        return identity(ctx.auth.issuer, user.id)

    Owner = Annotated[str, Depends(require)]

    @api.get("")
    def listing(project_id: ProjectId, owner: Owner):
        with connect(ctx, project_id, owner) as ws:
            return ws.list()

    @api.get("/capacity")
    async def capacity(
        project_id: ProjectId,
        owner: Owner,
        cpu: Annotated[int, Query(ge=100, le=128000)],
        memory: Annotated[int, Query(ge=256, le=1048576)],
        gpu: Annotated[int, Query(ge=0, le=16)] = 0,
    ):
        return {"fits": await workspace_fit(ctx.settings, cpu, memory, gpu)}

    @api.post("", status_code=201)
    async def create(project_id: ProjectId, owner: Owner, options: Options, user: Viewer):
        def provision():
            with connect(ctx, project_id, owner) as ws:
                return {"id": ws.create(options)}

        async with record_request(ctx.auth.memberships, user, project_id, "create", options.name) as target:
            async with locked(project_id, owner, options.name):
                result = await run_in_threadpool(provision)
                target["id"] = result["id"]
                return result

    @asynccontextmanager
    async def locked(project, owner, name):
        key = f"workspace:{project}:{owner}:{name}"
        async with ctx.auth.memberships.pool.connection() as conn:
            lock = await conn.execute(
                "SELECT pg_try_advisory_xact_lock(hashtextextended(%s,0)) AS held", (key,)
            )
            if not (await lock.fetchone())["held"]:
                raise HTTPException(409, "Workspace change in progress. Refresh the workspace list.")
            yield

    async def update(project_id, owner, user, uid, action, edit=None):
        name = "ws-" + str(uid)

        def lookup():
            with connect(ctx, project_id, owner) as ws:
                return Options.model_validate_json(ws.require(name).metadata.annotations[SPEC]).name

        def apply():
            with connect(ctx, project_id, owner) as ws:
                home = ws.require(name)
                if edit:
                    saved = Options.model_validate_json(home.metadata.annotations[SPEC])
                    ws.configure(home, edit)
                    changes = {}
                    for key in ("cpu", "memory", "image", "gpu"):
                        before, after = getattr(saved, key), getattr(edit, key)
                        if before != after:
                            changes[key] = after
                            changes["before_" + key] = before
                    target["changes"] = changes
                else:
                    ws.change_home(home, action, operation_id=target["operation_id"])

        async with record_request(ctx.auth.memberships, user, project_id, action, name, name) as target:
            target["name"] = await run_in_threadpool(lookup)
            async with locked(project_id, owner, target["name"]):
                await run_in_threadpool(apply)
            return {"updated": True}

    @api.post("/ws-{uid}/settings")
    async def configure(project_id: ProjectId, owner: Owner, user: Viewer, uid: UUID, edit: SettingsEdit):
        return await update(project_id, owner, user, uid, "configure", edit)

    @api.post("/ws-{uid}/{action}")
    async def change(
        project_id: ProjectId,
        owner: Owner,
        user: Viewer,
        uid: UUID,
        action: Literal["start", "stop", "restart", "delete"],
    ):
        return await update(project_id, owner, user, uid, action)

    return api
