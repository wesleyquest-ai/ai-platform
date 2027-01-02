from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Query, Request

from .. import catalog, db
from ..core.auth import Principal
from .dependencies import Context


def router(ctx: Context) -> APIRouter:
    api = APIRouter()
    auth = ctx.auth
    Viewer = ctx.viewer

    def require_manager(project: str, user: Principal | None) -> db.Memberships:
        if not user or not (user.admin or user.roles.get(project) == "owner"):
            raise HTTPException(403, "Project owner or administrator access is required.")
        if project not in ctx.definitions() or ctx.settings.kubernetes_mode == "demo":
            raise HTTPException(404, "Project not found")
        if not auth.memberships:
            raise HTTPException(503, "Portal membership database is not configured.")
        return auth.memberships

    @api.get("/admin/projects/{project_id}/members")
    async def members(
        project_id: catalog.ProjectId,
        user: Viewer,
        first: Annotated[int, Query(ge=0, le=2147483596)] = 0,
        q: str = Query("", max_length=255),
        role: Literal["", "owner", "developer", "viewer"] = "",
    ) -> list[db.Member]:
        return await require_manager(project_id, user).members(project_id, first, q.strip(), role)

    @api.post("/admin/projects/{project_id}/members")
    async def change_member(project_id: catalog.ProjectId, edit: db.Edit, request: Request, user: Viewer):
        if not user or not auth.origin or request.headers.get("origin") != auth.origin:
            raise HTTPException(403, "Invalid request origin.")
        await require_manager(project_id, user).edit(project_id, user.id, user.admin, edit)
        return {"updated": True}

    return api
