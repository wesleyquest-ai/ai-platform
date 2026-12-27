import asyncio
from typing import Literal

from fastapi import APIRouter, HTTPException

from ..catalog import ProjectId
from ..integrations import airflow
from ..services import pipeline_monitor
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
    async def integrations(user: Viewer, project: ProjectId | None = None, health: bool = False):
        manager(user, project)
        probes = [] if health else None
        data = await asyncio.to_thread(catalog, ctx, user, manage=True, project=project, probes=probes)
        if probes:
            states = await pipeline_monitor.snapshots(ctx.auth.memberships, probes)
            lookup = {(key, env): states.get((key, env, dag)) for key, env, _, dag in probes}
            for app in data["items"]:
                if app["integration"] != "airflow":
                    continue
                for row in app["connections"]:
                    state = lookup.get((row["project"], row["environment"]))
                    if state:
                        current = state["snapshot"]
                        row["checked"] = state["checked"]
                        row["last_success"] = (
                            (state.get("previous") or {}).get("at") if not current else state["checked"]
                        )
                        row["probe"] = (
                            "Import error"
                            if current and current.get("broken")
                            else "Reachable"
                            if current
                            else "Stale"
                            if state["stale"]
                            else "Check failed"
                            if state["checked"]
                            else "Checking"
                        )
        return data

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
