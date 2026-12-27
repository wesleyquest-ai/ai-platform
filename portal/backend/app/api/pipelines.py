"""Project members can read run state. Developers, owners and admins can run and inspect logs."""

import asyncio
from typing import Literal
from uuid import UUID

import httpx
from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict

from ..catalog import ProjectId
from ..integrations import airflow
from ..services import pipeline_activity
from ..services.applications import connections, public_link
from .dependencies import Context
from .pipeline_releases import release_router


class Launch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request_id: UUID


def router(ctx: Context):
    api = APIRouter()
    base = "/projects/{project}/pipelines"
    Viewer = ctx.viewer
    api.include_router(release_router(ctx))

    def operator(user, project, env):
        if env == "prod":
            return user.admin or user.roles.get(project) == "owner"
        return user.admin or user.roles.get(project) in ("developer", "owner")

    def access(user, project, privileged=False, env="dev"):
        if not user or not user.can_read(project) or (privileged and not operator(user, project, env)):
            raise HTTPException(403, "Pipeline access denied.")
        if project not in ctx.definitions() or ctx.settings.kubernetes_mode == "demo":
            raise HTTPException(404, "Project not found.")
        if env == "prod":
            if not ctx.definitions()[project].production:
                return None, None
            return airflow.connection(ctx.settings, project, env)
        return airflow.connection(ctx.settings, project)

    @api.get("/pipelines")
    def directory(user: Viewer):
        if not user:
            raise HTTPException(401, "Sign in required.")
        items = []
        unavailable = []
        for project, cfg, _ in connections(ctx, user):
            if cfg:
                items.extend({"project": project, "dag": dag} for dag in sorted(cfg["dags"]))
            else:
                unavailable.append(project)
        return {"items": items, "unavailable": unavailable}

    @api.get("/pipelines/summary")
    async def summary(user: Viewer, item: list[str] = Query(min_length=1, max_length=8)):
        if not user:
            raise HTTPException(401, "Sign in required.")
        requested = [key.partition(":") for key in item]
        if any(not sep or not dag or not user.can_read(project) for project, sep, dag in requested):
            raise HTTPException(403, "Pipeline access denied.")

        async def resolve(project):
            try:
                return await asyncio.to_thread(access, user, project)
            except HTTPException:
                return None, None

        keys = sorted({p for p, _, _ in requested})
        configs = dict(zip(keys, await asyncio.gather(*(resolve(p) for p in keys)), strict=True))

        def fetch(project, dag):
            cfg, created = configs[project]
            if not cfg or dag not in cfg["dags"]:
                return None
            try:
                with airflow.session(cfg, dag) as client:
                    return client.recent(created)
            except HTTPException:
                return None

        results = await asyncio.gather(*(asyncio.to_thread(fetch, p, d) for p, _, d in requested))
        return {"items": results}

    @api.get(base + "-{env}")
    @api.get(base)
    def pipelines(project: ProjectId, user: Viewer, env: Literal["dev", "prod"] = "dev"):
        cfg, _ = access(user, project, env=env)
        result = {"dags": sorted(cfg["dags"]) if cfg else [], "can_run": operator(user, project, env)}
        if user.admin and cfg:
            result["url"] = public_link(cfg["url"])
        return result

    @api.get(base + "-{env}" + "/{dag}/runs")
    @api.get(base + "/{dag}/runs")
    def history(
        project: ProjectId,
        dag: str,
        user: Viewer,
        env: Literal["dev", "prod"] = "dev",
        offset: int = Query(0, ge=0),
    ):
        cfg, created = access(user, project, env=env)
        with airflow.session(cfg, dag) as client:
            # Only a catalogued DAG's history may lag behind a new release.
            # Portal authorization, token exchange and run submission stay outside this handler.
            try:
                return client.history(created, offset)
            except httpx.HTTPStatusError as exc:
                if exc.response.status_code != 403:
                    raise
                raise HTTPException(
                    424, "Airflow denied access. Check the project's DAG permissions."
                ) from exc
            except HTTPException as exc:
                if exc.status_code != 404:
                    raise
                raise HTTPException(
                    424, "DAG not found in Airflow. Check DAG sync and import errors."
                ) from exc

    @api.post(base + "-{env}" + "/{dag}/runs")
    @api.post(base + "/{dag}/runs")
    async def launch(
        project: ProjectId,
        dag: str,
        user: Viewer,
        request: Request,
        body: Launch,
        env: Literal["dev", "prod"] = "dev",
    ):
        if not ctx.auth.origin or request.headers.get("origin") != ctx.auth.origin:
            raise HTTPException(403, "Invalid request origin.")
        cfg, _ = await asyncio.to_thread(access, user, project, True, env)
        if not cfg or dag not in cfg["dags"]:
            raise HTTPException(404, "Pipeline not found.")
        return await pipeline_activity.submit(ctx, user, project, dag, body.request_id, cfg)

    @api.get(base + "-{env}" + "/{dag}/runs/{run}")
    @api.get(base + "/{dag}/runs/{run}")
    def run_info(project: ProjectId, dag: str, run: str, user: Viewer, env: Literal["dev", "prod"] = "dev"):
        cfg, created = access(user, project, env=env)
        with airflow.session(cfg, dag) as client:
            return client.lookup(run, created)[1]

    @api.get(base + "-{env}" + "/{dag}/runs/{run}/tasks")
    @api.get(base + "/{dag}/runs/{run}/tasks")
    def tasks(project: ProjectId, dag: str, run: str, user: Viewer, env: Literal["dev", "prod"] = "dev"):
        cfg, created = access(user, project, env=env)
        with airflow.session(cfg, dag) as client:
            return client.tasks(client.run_path(run, created))

    @api.get(base + "-{env}" + "/{dag}/runs/{run}/logs")
    @api.get(base + "/{dag}/runs/{run}/logs")
    def logs(
        project: ProjectId,
        dag: str,
        run: str,
        user: Viewer,
        task: str,
        env: Literal["dev", "prod"] = "dev",
        attempt: int = Query(ge=1),
        index: int = Query(-1, ge=-1),
    ):
        cfg, created = access(user, project, True, env)
        with airflow.session(cfg, dag) as client:
            return client.logs(client.run_path(run, created), task, attempt, index)

    return api
