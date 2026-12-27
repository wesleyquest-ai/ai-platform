"""Developers operate DEV. Owners and administrators can also operate PROD."""

import asyncio
from typing import Literal
from uuid import UUID

import httpx
from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict

from ..catalog import ProjectId
from ..integrations import airflow
from ..services import pipeline_activity, pipeline_monitor
from ..services.applications import connections, public_link
from ..services.pipeline_directory import page_of
from . import pipeline_controls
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
        definitions = ctx.definitions()
        if project not in definitions or ctx.settings.kubernetes_mode == "demo":
            raise HTTPException(404, "Project not found.")
        if env == "prod":
            if not definitions[project].production:
                return None, None
            return airflow.connection(ctx.settings, project, env)
        return airflow.connection(ctx.settings, project)

    pipeline_controls.register(api, ctx, access)

    @api.get("/pipelines")
    async def directory(
        user: Viewer,
        env: Literal["dev", "prod", "all"] = "dev",
        project: ProjectId | None = None,
        health: bool = False,
        pin: list[str] = Query(default=[]),
        view: Literal["full", "list", "overview"] = "full",
        q: str = Query("", max_length=200),
        status: Literal["", "Failed", "Running", "Paused", "Unavailable"] = "",
        sort: Literal["", "recent", "failed"] = "",
        page: int = Query(1, ge=1),
        source: ProjectId | None = None,
        dag: str | None = Query(None, max_length=250),
    ):
        if not user:
            raise HTTPException(401, "Sign in required.")
        focus = (source or project, dag) if dag and (source or project) else None
        items = []
        unavailable = []
        bindings = []
        keys = []
        for target in ("dev", "prod") if env == "all" else (env,):
            rows = await asyncio.to_thread(lambda e=target: list(connections(ctx, user, project, e)))
            for key, cfg, binding_status in rows:
                bindings.append(dict(project=key, environment=target, status=binding_status))
                if cfg:
                    for dag_id in sorted(set(cfg["dags"])):
                        if not health or view == "full":
                            item = {"project": key, "dag": dag_id}
                            if env != "dev" or health:
                                item["environment"] = target
                            items.append(item)
                        if health:
                            keys.append((key, target, cfg["uid"], dag_id))
                elif binding_status == "Unavailable":
                    unavailable.append(key + " · " + target.upper())
        if not health:
            return {"items": items, "unavailable": unavailable}
        if view == "full":
            states = await pipeline_monitor.snapshots(ctx.auth.memberships, keys)
            for item in items:
                item["health"] = states.get((item["project"], item["environment"], item["dag"]))
            payload = {"items": items}
        else:
            payload = await page_of(
                ctx.auth.memberships, keys, q, status, sort, page, view == "overview", focus, pins=pin
            )
        return dict(
            **payload,
            bindings=bindings,
            projects=sorted(k for k in ctx.definitions() if user.can_read(k)),
            unavailable=unavailable,
        )

    @api.get("/pipelines/summary")
    async def summary(
        user: Viewer,
        item: list[str] = Query(min_length=1, max_length=8),
        env: Literal["dev", "prod"] = "dev",
    ):
        if not user:
            raise HTTPException(401, "Sign in required.")
        requested = [key.partition(":") for key in item]
        if any(not sep or not dag or not user.can_read(project) for project, sep, dag in requested):
            raise HTTPException(403, "Pipeline access denied.")

        async def resolve(project):
            try:
                return await asyncio.to_thread(access, user, project, False, env)
            except HTTPException:
                return None, None

        keys = sorted({p for p, _, _ in requested})
        configs = dict(zip(keys, await asyncio.gather(*(resolve(p) for p in keys)), strict=True))

        def fetch(project, dag):
            cfg, created = configs[project]
            if not cfg or dag not in cfg["dags"]:
                return None
            try:
                return airflow.snapshot(cfg, dag, created)
            except HTTPException:
                return None

        results = await asyncio.gather(*(asyncio.to_thread(fetch, p, d) for p, _, d in requested))
        return {"items": results}

    @api.get(base + "-{env}")
    @api.get(base)
    async def pipelines(
        project: ProjectId, user: Viewer, env: Literal["dev", "prod"] = "dev", health: bool = False
    ):
        cfg, _ = await asyncio.to_thread(access, user, project, env=env)
        result = {"dags": sorted(cfg["dags"]) if cfg else [], "can_run": operator(user, project, env)}
        if health:
            result["connected"] = bool(cfg)
            states = await pipeline_monitor.snapshots(
                ctx.auth.memberships, [(project, env, cfg["uid"], dag) for dag in result["dags"]]
            )
            result["health"] = {dag: states.get((project, env, dag)) for dag in result["dags"]}
        if user.admin and cfg:
            result["url"] = public_link(cfg["url"])
        return result

    @api.get(base + "-{env}" + "/{dag}/graph")
    @api.get(base + "/{dag}/graph")
    def graph(project: ProjectId, dag: str, user: Viewer, env: Literal["dev", "prod"] = "dev"):
        cfg, _ = access(user, project, env=env)
        with airflow.session(cfg, dag) as client:
            return client.graph()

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
