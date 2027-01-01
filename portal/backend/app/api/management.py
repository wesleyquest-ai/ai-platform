"""Portal administration. Identity and platform administrator grants remain in Keycloak."""

from typing import Literal

from fastapi import APIRouter, HTTPException, Query

from .. import catalog
from . import management_reports
from .dependencies import Context


def router(ctx: Context):
    api = APIRouter()
    Viewer = ctx.viewer

    def access(user):
        ctx.require_operator(user)
        if not ctx.auth.memberships:
            raise HTTPException(503, "Portal database unavailable.")
        return ctx.auth.memberships

    @api.get("/admin/users")
    async def users(
        user: Viewer,
        page: int = Query(1, ge=1, le=100000),
        q: str = Query("", max_length=100),
        project: catalog.ProjectId | None = None,
        role: Literal["viewer", "developer", "owner", ""] = "",
        unassigned: bool = False,
        sort: Literal["", "recent"] = "",
    ):
        db = access(user)
        async with db.pool.connection() as conn:
            users = await conn.execute(
                """WITH active AS NOT MATERIALIZED (
                    SELECT e.* FROM project_members e WHERE e.issuer=%s
                    AND NOT EXISTS (SELECT 1 FROM project_deletions d
                        WHERE d.issuer=e.issuer AND d.project=e.project)
                ), page AS (
                   SELECT issuer,subject,username,last_login_at,
                       CASE WHEN %s THEN last_login_at END AS recent
                   FROM portal_users a WHERE issuer=%s
                     AND strpos(lower(username),lower(%s))>0
                     AND (NOT %s OR NOT EXISTS (SELECT 1 FROM active e
                           WHERE e.issuer=a.issuer AND e.subject=a.subject))
                     AND (%s OR EXISTS (SELECT 1 FROM active e
                         WHERE e.issuer=a.issuer AND e.subject=a.subject AND (%s='' OR e.project=%s)
                           AND (%s='' OR e.role=%s)))
                   ORDER BY recent DESC NULLS LAST,username,subject LIMIT 51 OFFSET %s
                )
                SELECT u.subject AS id,u.username,u.last_login_at,
                coalesce(jsonb_object_agg(m.project,m.role) FILTER (WHERE m.project IS NOT NULL),'{}') roles
                FROM page u LEFT JOIN active m USING(issuer,subject)
                GROUP BY u.subject,u.username,u.last_login_at,u.recent
                ORDER BY u.recent DESC NULLS LAST,u.username,u.subject""",
                (
                    db.issuer,
                    sort == "recent",
                    db.issuer,
                    q.strip(),
                    unassigned,
                    not project and not role,
                    project or "",
                    project or "",
                    role,
                    role,
                    (page - 1) * 50,
                ),
            )
            items = await users.fetchall()
            return {"users": items[:50], "more": len(items) > 50}

    api.include_router(management_reports.router(ctx, access))
    return api
