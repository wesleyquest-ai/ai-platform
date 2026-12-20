from fastapi import APIRouter, HTTPException, Request
from kubernetes.client.exceptions import ApiException
from kubernetes.config import ConfigException
from urllib3.exceptions import HTTPError

from .. import catalog, pool
from ..integrations import drain, gitops, kubernetes
from ..project_renderer import development_namespace
from ..quota import FIELDS, container_defaults
from ..services import deletions, operations
from ..services import projects as management
from ..services.allocation import allocated
from .dependencies import Context


def router(ctx: Context) -> APIRouter:
    api = APIRouter()
    settings = ctx.settings
    auth = ctx.auth
    Viewer = ctx.viewer

    @api.get("/admin/projects")
    async def project_options(user: Viewer):
        ctx.require_operator(user)
        held = await operations.holds(auth.memberships) if settings.database_url else {}
        return {
            **({"holds": held} if held else {}),
            "enabled": bool(settings.gitops_repository and settings.gitops_write_token),
            "projects": ctx.definitions(),
            "deleted": catalog.deleted(settings.projects_file),
        }

    @api.get("/admin/resource-pool")
    def reserve(user: Viewer) -> pool.Reserve:
        ctx.require_operator(user)
        return pool.read(settings.projects_file)

    @api.post("/admin/resource-pool")
    async def update_reserve(change: pool.ReserveChange, request: Request, user: Viewer):
        ctx.require_operator(user)
        if not user or not auth.origin or request.headers.get("origin") != auth.origin:
            raise HTTPException(403, "Invalid request origin.")
        return await management.update_reserve(
            change,
            ctx.definitions(),
            settings,
            user,
            await operations.holds(auth.memberships) if settings.database_url else {},
        )

    @api.get("/admin/projects/quota-defaults")
    def quota_defaults(user: Viewer) -> dict[str, int]:
        ctx.require_operator(user)
        if not settings.gitops_repository or not settings.gitops_write_token:
            raise HTTPException(503, "GitOps writes are disabled.")
        try:
            source = settings.projects_file.with_name("limit-range.yaml").read_text()
        except (OSError, UnicodeError) as exc:
            raise HTTPException(503, "Check limit-range.yaml in the portal-projects ConfigMap.") from exc
        return {
            **container_defaults(source),
            "defaultClaims": catalog.DEFAULT_STORAGE.claims,
            "defaultStorageGi": catalog.DEFAULT_STORAGE.requestsGi,
        }

    @api.get("/admin/projects/{project_id}/delete-check")
    def delete_check(project_id: catalog.ProjectId, user: Viewer):
        ctx.require_operator(user)
        if project_id not in ctx.definitions():
            raise HTTPException(404, "Project not found")
        try:
            return drain.preview(project_id, settings)
        except (ApiException, HTTPError, OSError, ConfigException) as exc:
            raise HTTPException(503, "Cannot verify workloads, Pods and volume claims.") from exc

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
        if not target:
            raise HTTPException(404, "Project not found")
        try:
            value = kubernetes.quota_status(
                development_namespace(project_id),
                settings.kubernetes_mode,
                settings.kubeconfig,
                gitops.hard_limits(target),
            )
        except (ApiException, HTTPError, OSError, ConfigException, ValueError, ArithmeticError):
            value = "Unavailable"
        return {"state": value, "definition": target}

    @api.post("/admin/projects")
    async def manage_project(change: catalog.Change, request: Request, user: Viewer):
        ctx.require_operator(user)
        if not user or not auth.origin or request.headers.get("origin") != auth.origin:
            raise HTTPException(403, "Invalid request origin.")
        if settings.database_url and auth.memberships:
            async with auth.memberships.pool.connection() as conn:
                pending = await conn.execute(
                    "SELECT 1 FROM project_deletions WHERE issuer=%s AND project=%s",
                    (auth.memberships.issuer, change.id),
                )
                if await pending.fetchone():
                    raise HTTPException(409, "Deletion already recorded for this project ID.")
        projects = ctx.definitions()
        if change.action == "create" and change.project and not change.project.storageQuota:
            change.project.storageQuota = catalog.DEFAULT_STORAGE.model_copy()
        if settings.database_url and auth.memberships and change.action != "purge":
            change.validate_against(projects)
            held = await operations.holds(auth.memberships)
            return await operations.track(
                auth.memberships,
                change,
                user.id,
                lambda: management.manage_project(change, projects, settings, user, held),
            )
        return await management.manage_project(change, projects, settings, user)

    def store(user, request=None):
        ctx.require_operator(user)
        if request and (not auth.origin or request.headers.get("origin") != auth.origin):
            raise HTTPException(403, "Invalid request origin.")
        if not auth.memberships:
            raise HTTPException(503, "Deletion database unavailable.")
        return auth.memberships

    @api.get("/admin/deletions")
    async def deletion_history(user: Viewer):
        return await deletions.history(store(user))

    @api.post("/admin/deletions/{project_id}", status_code=202)
    async def enqueue(
        project_id: catalog.ProjectId, confirm: deletions.Confirm, request: Request, user: Viewer
    ):
        return await deletions.enqueue(
            store(user, request), project_id, user.id, confirm, settings, ctx.definitions()
        )

    @api.post("/admin/deletions/{project_id}/retry", status_code=202)
    async def retry(project_id: catalog.ProjectId, request: Request, user: Viewer):
        return await deletions.retry(store(user, request), project_id, user.id)

    return api
