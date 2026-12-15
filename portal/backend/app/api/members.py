import logging
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, Request

from .. import catalog
from ..auth import Principal
from ..integrations import membership
from ..services.projects import ensure_group
from .dependencies import Context

logger = logging.getLogger(__name__)


def router(ctx: Context) -> APIRouter:
    api = APIRouter()
    settings = ctx.settings
    auth = ctx.auth
    Viewer = ctx.viewer

    async def project_members(
        project_id: str, user: Principal | None, edit: membership.Edit | None, first: int = 0
    ):
        ctx.require_operator(user)
        if project_id not in ctx.definitions():
            raise HTTPException(404, "Project not found")
        if not settings.member_secret or not settings.member_admin_url or not settings.oidc_issuer:
            raise HTTPException(503, "Keycloak membership management is not configured.")
        if settings.member_admin_url.scheme != "https" or settings.oidc_issuer.scheme != "https":
            raise HTTPException(503, "Keycloak membership management requires HTTPS.")
        return await membership.access(
            str(settings.oidc_issuer),
            str(settings.member_admin_url),
            settings.member_secret,
            project_id,
            edit,
            first=first,
        )

    @api.post("/admin/projects/{project_id}/group")
    async def prepare_group(project_id: catalog.ProjectId, request: Request, user: Viewer):
        ctx.require_operator(user)
        if not user or not auth.origin or request.headers.get("origin") != auth.origin:
            raise HTTPException(403, "Invalid request origin.")
        if project_id not in ctx.definitions():
            raise HTTPException(404, "Project not found")
        await ensure_group(settings, project_id)
        return {"ready": True}

    @api.get("/admin/projects/{project_id}/members")
    async def members(
        project_id: catalog.ProjectId, user: Viewer, first: Annotated[int, Query(ge=0, le=2147483596)] = 0
    ) -> list[membership.Member]:
        return await project_members(project_id, user, None, first)

    @api.post("/admin/projects/{project_id}/members")
    async def change_member(
        project_id: catalog.ProjectId, edit: membership.Edit, request: Request, user: Viewer
    ):
        if not user or not auth.origin or request.headers.get("origin") != auth.origin:
            raise HTTPException(403, "Invalid request origin.")
        result = await project_members(project_id, user, edit)
        logger.info(
            "Project membership %s project=%s actor=%s member=%s",
            edit.action,
            project_id,
            user.id,
            result[0].id,
        )
        return {"updated": True}

    return api
