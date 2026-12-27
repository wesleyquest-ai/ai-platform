from typing import Literal

from fastapi import APIRouter, HTTPException

from ..catalog import ProjectId
from ..integrations import airflow
from ..services.applications import catalog
from .dependencies import Context
from .pipeline_access import router as access_router


def router(ctx: Context):
    api = APIRouter()
    api.include_router(access_router(ctx))
    Viewer = ctx.viewer

    def manager(user, project):
        if not user or (
            not user.admin
            and not (project and user.can_read(project) and user.roles.get(project) == "owner")
        ):
            raise HTTPException(403, "Integration access denied.")
        if project and project not in ctx.definitions():
            raise HTTPException(404, "Project unavailable.")

    @api.get("/applications")
    def applications(user: Viewer):
        if not user:
            raise HTTPException(401, "Sign in required.")
        return catalog(ctx, user)

    @api.get("/integrations")
    def integrations(user: Viewer, project: ProjectId | None = None):
        manager(user, project)
        return catalog(ctx, user, manage=True, project=project)

    @api.get("/projects/{project}/integrations/airflow/check")
    def check(project: ProjectId, user: Viewer, env: Literal["dev", "prod"] = "dev"):
        manager(user, project)
        if ctx.settings.kubernetes_mode == "demo" or (
            env == "prod" and not ctx.definitions()[project].production
        ):
            raise HTTPException(404, "Airflow unavailable.")
        cfg, _ = airflow.connection(ctx.settings, project, env)
        if not cfg or not cfg["dags"]:
            raise HTTPException(404, "Airflow is not connected.")
        # Probe one permitted DAG using the existing service account. Never launch a run.
        dag = sorted(cfg["dags"])[0]
        with airflow.session(cfg, dag) as client:
            return {"dag": dag, "paused": client.paused()}

    return api
