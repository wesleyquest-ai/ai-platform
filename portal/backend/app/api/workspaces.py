"""Project-scoped, owner-only management and one-use browser handoff."""

from contextlib import contextmanager
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from kubernetes.client.exceptions import ApiException
from kubernetes.config import ConfigException
from starlette.concurrency import run_in_threadpool
from urllib3.exceptions import HTTPError

from ..catalog import ProjectId
from ..integrations.kubernetes import _core_api
from ..integrations.workspaces import Options, Workspaces, identity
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
            )
    except ApiException as exc:
        if exc.status in (409, 422):
            raise HTTPException(409, "Resource conflict. Refresh the workspace list.") from exc
        raise HTTPException(503, "Check workspace permissions, project quotas and storage.") from exc
    except (HTTPError, ConfigException, OSError) as exc:
        raise HTTPException(503, "Workspace cluster unavailable.") from exc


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
    async def create(project_id: ProjectId, owner: Owner, options: Options):
        def provision():
            with connect(ctx, project_id, owner) as ws:
                return {"id": ws.create(options)}

        # The API replicas share a database. Keep the lock through the first start.
        key = f"workspace:{project_id}:{owner}:{options.name}"
        async with ctx.auth.memberships.pool.connection() as conn:
            lock = await conn.execute(
                "SELECT pg_try_advisory_xact_lock(hashtextextended(%s,0)) AS held", (key,)
            )
            if not (await lock.fetchone())["held"]:
                raise HTTPException(409, "Workspace creation in progress. Refresh the workspace list.")
            return await run_in_threadpool(provision)

    @api.post("/ws-{uid}/{action}")
    def change(
        project_id: ProjectId,
        owner: Owner,
        uid: UUID,
        action: Literal["start", "stop", "restart", "delete"],
    ):
        with connect(ctx, project_id, owner) as ws:
            ws.change("ws-" + str(uid), action)
            return {"updated": True}

    return api
