"""Role-scoped summaries. Detailed project traces remain operator-only."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query

from ..catalog import ProjectId
from .dependencies import Context

ACCESS = """issuer=%(issuer)s AND (%(admin)s OR (resource<>'registry' AND (project=ANY(%(owners)s)
                       OR (project=ANY(%(allowed)s) AND actor=%(actor)s))))"""


def router(ctx: Context):
    api = APIRouter(prefix="/activity")
    Viewer = ctx.viewer

    def scope(user):
        if not user:
            raise HTTPException(401, "Sign in required.")
        db = ctx.auth.memberships
        if not db:
            raise HTTPException(503, "Activity unavailable.")
        allowed = [p for p in ctx.project_ids() if user.can_read(p)] if not user.admin else []
        owners = [p for p in allowed if user.roles.get(p) == "owner"]
        return db, dict(issuer=db.issuer, admin=user.admin, actor=user.id, owners=owners, allowed=allowed)

    @api.get("/running")
    async def running(user: Viewer, watch: bool = False):
        db, access = scope(user)
        async with db.pool.connection() as conn:
            rows = await conn.execute(
                """SELECT count(*) AS running FROM activity_feed
                   WHERE phase NOT IN ('done','verified') AND failure IS NULL AND """
                + ACCESS,
                access,
            )
            result = await rows.fetchone()
            if watch:
                recent = await conn.execute(
                    """SELECT id,project,kind,action,service,workspace,
                    CASE WHEN actor=%(actor)s THEN workspace_id END AS workspace_id,
                    run_id,environment,
                    updated_at,phase,
                    CASE WHEN failure IS NULL THEN 'Succeeded' ELSE 'Failed' END AS status
                    FROM activity_feed WHERE updated_at>=now()-interval '1 hour'
                    AND (failure IS NOT NULL OR phase IN ('done','verified')) AND """
                    + ACCESS
                    + " ORDER BY updated_at DESC,id LIMIT 30",
                    access,
                )
                result["recent"] = await recent.fetchall()
            return result

    @api.get("")
    async def listing(
        user: Viewer,
        q: str = Query("", max_length=100),
        project: ProjectId | None = None,
        resource: Literal["project", "workspace", "deployment", "pipeline", "registry"] | None = None,
        service: str | None = Query(None, max_length=63),
        environment: Literal["dev", "prod"] | None = None,
        status: Literal["Running", "Failed", "Succeeded", "Unconfirmed"] | None = None,
        distinguish_unknown: bool = False,
        window_end: datetime | None = None,
        hours: Literal["24", "168", "720", "2160"] | None = None,
        page: int = Query(1, ge=1, le=100000),
        operation: UUID | None = None,
    ):
        if window_end and (not window_end.tzinfo or hours != "24"):
            raise HTTPException(422, "Choose a 24-hour window with a time zone.")
        db, access = scope(user)
        async with db.pool.connection() as conn:
            rows = await conn.execute(
                """WITH visible AS (
                    SELECT id,username,project,resource,kind,action,service,environment,workspace,
                      actor=%(actor)s AS own,workspace_id,run_id,phase,started_at,updated_at,
                      CASE WHEN %(distinct)s AND phase='unconfirmed' THEN 'Unconfirmed'
                           WHEN failure IS NOT NULL THEN 'Failed'
                           WHEN phase IN ('done','verified') THEN 'Succeeded' ELSE 'Running' END AS status,
                      CASE WHEN resource='project' AND NOT %(admin)s AND failure IS NOT NULL
                           THEN 'Project operation failed. Contact a platform administrator.'
                           ELSE failure END AS failure
                    FROM activity_feed
                    WHERE """
                + ACCESS
                + """
                    AND (%(operation)s::uuid IS NULL OR id=%(operation)s)
                ), matches AS (
                    SELECT * FROM visible WHERE (%(project)s::text IS NULL OR project=%(project)s)
                    AND (%(resource)s::text IS NULL OR resource=%(resource)s)
                    AND (%(service)s::text IS NULL OR service=%(service)s)
                    AND (%(environment)s::text IS NULL OR environment=%(environment)s)
                    AND (%(hours)s::integer IS NULL OR
                         started_at>coalesce(%(window_end)s::timestamptz,now())
                            -make_interval(hours=>%(hours)s::integer))
                    AND (%(window_end)s::timestamptz IS NULL OR started_at<=%(window_end)s)
                    AND (%(q)s='' OR
                         strpos(lower(concat_ws(' ',action,CASE WHEN kind='service' THEN 'service'
                        ELSE resource END,project,workspace,service,environment,username)),lower(%(q)s))>0)
                ), page AS (
                    SELECT * FROM matches WHERE (%(status)s::text IS NULL OR status=%(status)s)
                    ORDER BY started_at DESC,id LIMIT 16 OFFSET %(offset)s
                )
                SELECT count(*) AS total,count(*) FILTER (WHERE status='Running') AS running,
                    count(*) FILTER (WHERE status='Succeeded') AS succeeded,
                    count(*) FILTER (WHERE status='Failed') AS failed,
                    count(*) FILTER (WHERE status='Unconfirmed') AS unconfirmed,
                    (SELECT json_agg(page ORDER BY started_at DESC,id) FROM page) AS items
                FROM matches""",
                dict(
                    **access,
                    project=project,
                    resource=resource,
                    service=service,
                    environment=environment,
                    status=status,
                    distinct=distinguish_unknown or status == "Unconfirmed",
                    hours=hours,
                    window_end=window_end,
                    q=q.strip(),
                    operation=operation,
                    offset=(page - 1) * 15,
                ),
            )
            counts = await rows.fetchone()
            if not distinguish_unknown and status != "Unconfirmed":
                counts.pop("unconfirmed")
            items = counts.pop("items") or []
            releases = {r["id"]: r for r in items[:15] if r["kind"] == "pipeline" and r["action"] != "run"}
            if releases:
                history = await conn.execute(
                    """SELECT id,milestones FROM pipeline_releases
                       WHERE issuer=%s AND id=ANY(%s::uuid[])""",
                    (db.issuer, list(releases)),
                )
                for record in await history.fetchall():
                    releases[str(record["id"])]["milestones"] = record["milestones"]
            configured = {
                r["id"]: r for r in items[:15] if r["kind"] == "workspace" and r["action"] == "configure"
            }
            if configured:
                changes = await conn.execute(
                    "SELECT id,changes FROM workspace_operations WHERE issuer=%s AND id=ANY(%s::uuid[])",
                    (db.issuer, list(configured)),
                )
                for record in await changes.fetchall():
                    configured[str(record["id"])]["target"] = record["changes"]
            return {"items": items[:15], "more": len(items) > 15, "counts": counts}

    return api
