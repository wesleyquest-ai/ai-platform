from fastapi import APIRouter, HTTPException, Request
from kubernetes.client.exceptions import ApiException
from kubernetes.config import ConfigException
from urllib3.exceptions import HTTPError

from .. import catalog, pool
from ..integrations import gitops, kubernetes
from ..quota import FIELDS
from ..schemas import ProjectCommit
from ..services import projects as management
from ..services.allocation import allocated
from .dependencies import Context


def router(ctx: Context) -> APIRouter:
    api = APIRouter()
    settings = ctx.settings
    auth = ctx.auth
    Viewer = ctx.viewer

    @api.get("/admin/projects")
    def project_options(user: Viewer):
        ctx.require_operator(user)
        return {
            "enabled": bool(settings.gitops_repository and settings.gitops_write_token),
            "projects": ctx.definitions(),
        }

    @api.get("/admin/projects/history")
    async def project_history(user: Viewer) -> list[ProjectCommit]:
        ctx.require_operator(user)
        if not settings.gitops_repository or not settings.gitops_write_token:
            raise HTTPException(503, "GitOps history access is not configured.")
        return await gitops.history(settings.gitops_repository, settings.gitops_write_token)

    @api.get("/admin/resource-pool")
    def reserve(user: Viewer) -> pool.Reserve:
        ctx.require_operator(user)
        return pool.read(settings.projects_file)

    @api.post("/admin/resource-pool")
    async def update_reserve(change: pool.ReserveChange, request: Request, user: Viewer):
        ctx.require_operator(user)
        if not user or not auth.origin or request.headers.get("origin") != auth.origin:
            raise HTTPException(403, "Invalid request origin.")
        return await management.update_reserve(change, ctx.definitions(), settings, user)

    @api.get("/admin/projects/quota-defaults")
    async def quota_defaults(user: Viewer) -> dict[str, int]:
        ctx.require_operator(user)
        if not settings.gitops_repository or not settings.gitops_write_token:
            raise HTTPException(503, "GitOps writes are disabled.")
        return await gitops.read_defaults(settings.gitops_repository, settings.gitops_write_token)

    @api.get("/admin/projects/{project_id}/allocated")
    async def project_allocated(project_id: catalog.ProjectId, user: Viewer) -> dict[str, int]:
        ctx.require_operator(user)
        if project_id not in ctx.definitions():
            raise HTTPException(404, "Project not found")
        return await allocated(settings, project_id, FIELDS)

    @api.get("/admin/projects/{project_id}/state")
    def state(project_id: catalog.ProjectId, user: Viewer):
        ctx.require_operator(user)
        target = ctx.definitions().get(project_id)
        try:
            value = kubernetes.quota_status(
                project_id,
                settings.kubernetes_mode,
                settings.kubeconfig,
                gitops.hard_limits(target) if target else None,
            )
        except (ApiException, HTTPError, OSError, ConfigException, ValueError, ArithmeticError):
            value = "Unavailable"
        return {"state": value, "definition": target}

    @api.post("/admin/projects")
    async def manage_project(change: catalog.Change, request: Request, user: Viewer):
        ctx.require_operator(user)
        if not user or not auth.origin or request.headers.get("origin") != auth.origin:
            raise HTTPException(403, "Invalid request origin.")
        return await management.manage_project(change, ctx.definitions(), settings, user)

    return api
