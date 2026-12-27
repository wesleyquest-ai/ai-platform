"""Project metadata for the signed-in user, scoped to the current catalog."""

from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict

from .. import catalog
from .dependencies import Context


class Preference(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["favorite", "unfavorite", "visit"]


def router(ctx: Context):
    api = APIRouter(prefix="/me/projects")
    Viewer = ctx.viewer

    def visible(user):
        if not user:
            raise HTTPException(403, "Sign in to access project preferences.")
        if ctx.settings.kubernetes_mode == "demo" or not ctx.auth.memberships:
            raise HTTPException(404, "Project preferences unavailable.")
        return {key: item for key, item in ctx.definitions().items() if user.can_read(key)}

    @api.get("")
    async def metadata(user: Viewer):
        projects = visible(user)
        db = ctx.auth.memberships
        async with db.pool.connection() as conn:
            rows = await conn.execute(
                """
              WITH visible AS (SELECT unnest(%s::text[]) AS project),
              counts AS (SELECT project,count(*) AS members FROM effective_members
                WHERE issuer=%s GROUP BY project),
              changes AS (SELECT project,min(started_at) FILTER (WHERE kind='create') AS created_at,
                max(updated_at) AS updated_at FROM project_changes
                WHERE issuer=%s AND phase='done' GROUP BY project)
              SELECT v.project, coalesce(favorite,false) AS favorite,visited_at,
                coalesce(members,0) AS members,created_at,updated_at
              FROM visible v LEFT JOIN counts USING(project) LEFT JOIN changes USING(project)
              LEFT JOIN project_preferences p ON p.project=v.project AND p.issuer=%s AND p.subject=%s
            """,
                (list(projects), db.issuer, db.issuer, db.issuer, user.id),
            )
            return {
                row["project"]: {**row, "description": projects[row["project"]].description}
                async for row in rows
            }

    @api.post("/{key}")
    async def update(key: catalog.ProjectId, edit: Preference, request: Request, user: Viewer):
        if not ctx.auth.origin or request.headers.get("origin") != ctx.auth.origin:
            raise HTTPException(403, "Invalid request origin.")
        if key not in visible(user):
            raise HTTPException(404, "Project not found.")
        db = ctx.auth.memberships
        async with db.pool.connection() as conn:
            await conn.execute(
                """
              INSERT INTO project_preferences(issuer,subject,project,favorite,visited_at)
              VALUES (%s,%s,%s,%s,CASE WHEN %s THEN now() END)
              ON CONFLICT (issuer,subject,project) DO UPDATE SET
                favorite=CASE WHEN excluded.visited_at IS NULL THEN excluded.favorite
                              ELSE project_preferences.favorite END,
                visited_at=coalesce(excluded.visited_at,project_preferences.visited_at)
            """,
                (db.issuer, user.id, key, edit.action == "favorite", edit.action == "visit"),
            )
        return {"project": key}

    return api
