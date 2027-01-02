from typing import Literal

from fastapi import APIRouter, HTTPException, Request

from ..catalog import ProjectId
from ..services.releases import Change, authorize, release
from ..services.service_operations import track
from .dependencies import Context


def router(ctx: Context):
    api = APIRouter(prefix="/projects/{project}/releases/{env}/{name}")
    Viewer = ctx.viewer

    @api.get("")
    async def plan(project: ProjectId, env: Literal["dev", "prod"], name: str, user: Viewer):
        return await release(ctx, user, project, env, name)

    @api.post("")
    async def submit(
        project: ProjectId,
        env: Literal["dev", "prod"],
        name: str,
        user: Viewer,
        request: Request,
        change: Change,
    ):
        if not ctx.auth.origin or request.headers.get("origin") != ctx.auth.origin:
            raise HTTPException(403, "Invalid request origin.")
        authorize(ctx, user, project, env)
        return await track(
            ctx,
            user,
            project,
            env,
            name,
            change.action,
            dict(uid=change.uid, digest=change.target, previous=change.current),
            lambda: release(ctx, user, project, env, name, change),
        )

    return api
