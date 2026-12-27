"""Project members can read run state. Developers, owners and admins can run and inspect logs."""

import asyncio
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict

from ..catalog import ProjectId
from ..integrations import airflow
from ..services import pipeline_activity
from .dependencies import Context


class Launch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request_id: UUID


def router(ctx: Context):
    api = APIRouter()
    base = "/projects/{project}/pipelines"
    Viewer = ctx.viewer

    def operator(user, project):
        return user.admin or user.roles.get(project) in ("developer", "owner")

    def access(user, project, privileged=False):
        if not user or not user.can_read(project) or (privileged and not operator(user, project)):
            raise HTTPException(403, "Pipeline access denied.")
        if project not in ctx.definitions() or ctx.settings.kubernetes_mode == "demo":
            raise HTTPException(404, "Project not found.")
        return airflow.connection(ctx.settings, project)

    @api.get("/pipelines")
    def directory(user: Viewer):
        if not user:
            raise HTTPException(401, "Sign in required.")
        items = []
        unavailable = []
        if ctx.settings.kubernetes_mode != "demo":
            for project in sorted(ctx.definitions()):
                if not user.can_read(project):
                    continue
                try:
                    cfg, _ = airflow.connection(ctx.settings, project)
                except HTTPException:
                    unavailable.append(project)
                    continue
                if cfg:
                    items.extend({"project": project, "dag": dag} for dag in sorted(cfg["dags"]))
        return {"items": items, "unavailable": unavailable}

    @api.get(base)
    def pipelines(project: ProjectId, user: Viewer):
        cfg, _ = access(user, project)
        return {"dags": sorted(cfg["dags"]) if cfg else [], "can_run": operator(user, project)}

    @api.get(base + "/{dag}/runs")
    def history(project: ProjectId, dag: str, user: Viewer, offset: int = Query(0, ge=0)):
        cfg, created = access(user, project)
        with airflow.session(cfg, dag) as client:
            return client.history(created, offset)

    @api.post(base + "/{dag}/runs")
    async def launch(project: ProjectId, dag: str, user: Viewer, request: Request, body: Launch):
        if not ctx.auth.origin or request.headers.get("origin") != ctx.auth.origin:
            raise HTTPException(403, "Invalid request origin.")
        cfg, _ = await asyncio.to_thread(access, user, project, True)
        if not cfg or dag not in cfg["dags"]:
            raise HTTPException(404, "Pipeline not found.")
        return await pipeline_activity.submit(ctx, user, project, dag, body.request_id, cfg)

    @api.get(base + "/{dag}/runs/{run}")
    def run_info(project: ProjectId, dag: str, run: str, user: Viewer):
        cfg, created = access(user, project)
        with airflow.session(cfg, dag) as client:
            return client.lookup(run, created)[1]

    @api.get(base + "/{dag}/runs/{run}/tasks")
    def tasks(project: ProjectId, dag: str, run: str, user: Viewer):
        cfg, created = access(user, project)
        with airflow.session(cfg, dag) as client:
            return client.tasks(client.run_path(run, created))

    @api.get(base + "/{dag}/runs/{run}/logs")
    def logs(
        project: ProjectId,
        dag: str,
        run: str,
        user: Viewer,
        task: str,
        attempt: int = Query(ge=1),
        index: int = Query(-1, ge=-1),
    ):
        cfg, created = access(user, project, True)
        with airflow.session(cfg, dag) as client:
            return client.logs(client.run_path(run, created), task, attempt, index)

    return api
