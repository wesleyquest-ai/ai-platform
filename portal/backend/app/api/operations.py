import re
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query

from ..catalog import ProjectId
from .dependencies import Context

BASE = """
SELECT o.*,coalesce(u.username,'Platform admin') AS username,
CASE WHEN failure IS NOT NULL THEN 'Failed' WHEN phase='done' THEN 'Succeeded'
ELSE 'Running' END AS status
FROM portal_operations o LEFT JOIN portal_users u ON o.issuer=u.issuer AND o.actor=u.subject
WHERE o.issuer=%s
"""


def readable_inventory(detail):
    # Early deletion records stored str(dict) instead of a human-readable summary.
    if not detail or not detail.startswith("{"):
        return detail
    counts = re.findall(r"'([a-z_]+)': (\d+)", detail)
    return ", ".join(f"{name.replace('_', ' ')} × {n}" for name, n in counts if n != "0") or "No workloads"


def router(ctx: Context):
    api = APIRouter(prefix="/admin/operations")
    Viewer = ctx.viewer

    def store(user):
        ctx.require_operator(user)
        if not ctx.auth.memberships:
            raise HTTPException(503, "Operation history unavailable.")
        return ctx.auth.memberships

    @api.get("")
    async def listing(
        user: Viewer,
        q: str = Query("", max_length=100),
        status: Literal["Running", "Failed", "Succeeded"] | None = None,
        page: int = Query(1, ge=1, le=100000),
        latest: bool = False,
        kind: Literal["create", "update", "delete"] | None = None,
        hours: Literal["24", "168", "720"] | None = None,
        project: ProjectId | None = None,
    ):
        db = store(user)
        async with db.pool.connection() as conn:
            if latest:
                rows = await conn.execute(
                    "SELECT * FROM (SELECT DISTINCT ON (project) * FROM ("
                    + BASE
                    + """) t
                    ORDER BY project,started_at DESC) latest
                    WHERE NOT (kind='delete' AND phase='done') ORDER BY started_at DESC""",
                    (db.issuer,),
                )
                return {"items": await rows.fetchall()}
            # Count across all matching pages before applying the selected status.
            result = await conn.execute(
                "WITH matches AS (SELECT * FROM ("
                + BASE
                + """) t WHERE (%s::text IS NULL OR project=%s)
                AND (%s::text IS NULL OR kind=%s)
                AND (%s::integer IS NULL OR started_at>=now()-make_interval(hours=>%s::integer))
                AND strpos(lower(project || ' ' || username || ' ' || kind), lower(%s))>0),
                page AS (SELECT * FROM matches WHERE (%s::text IS NULL OR status=%s)
                    ORDER BY started_at DESC,id LIMIT 16 OFFSET %s)
                SELECT count(*) AS total,
                  count(*) FILTER (WHERE status='Running') AS running,
                  count(*) FILTER (WHERE status='Succeeded') AS succeeded,
                  count(*) FILTER (WHERE status='Failed') AS failed,
                  (SELECT json_agg(page ORDER BY started_at DESC,id) FROM page) AS items
                FROM matches""",
                (
                    db.issuer,
                    project,
                    project,
                    kind,
                    kind,
                    hours,
                    hours,
                    q.strip(),
                    status,
                    status,
                    (page - 1) * 15,
                ),
            )
            counts = await result.fetchone()
            items = counts.pop("items") or []
            return {"items": items[:15], "more": len(items) > 15, "counts": counts}

    async def lookup(conn, issuer, oid):
        rows = await conn.execute(BASE + " AND o.id=%s", (issuer, oid))
        row = await rows.fetchone()
        if not row:
            raise HTTPException(404, "Operation not found.")
        return row

    @api.get("/{oid}")
    async def detail(oid: UUID, user: Viewer):
        db = store(user)
        async with db.pool.connection() as conn:
            row = await lookup(conn, db.issuer, oid)
            settings = ctx.settings
            url = settings.gitops_web_url
            suffix = "/-/commit/" if settings.gitops_provider == "gitlab" else "/commit/"
            return {
                **row,
                "repository": settings.gitops_repository,
                "commit_base": url + suffix if url else None,
            }

    @api.get("/{oid}/events")
    async def events(oid: UUID, user: Viewer, after: int = Query(0, ge=0, le=2**63 - 1)):
        db = store(user)
        async with db.pool.connection() as conn:
            op = await lookup(conn, db.issuer, oid)
            fields = "SELECT id,phase,detail,revision,occurred_at,calls FROM "
            if op["kind"] == "delete":
                rows = await conn.execute(
                    fields
                    + """deletion_events WHERE issuer=%s AND project=%s
                    AND id>%s ORDER BY id LIMIT 101""",
                    (db.issuer, op["project"], after),
                )
            else:
                rows = await conn.execute(
                    fields
                    + """change_events WHERE operation_id=%s
                    AND id>%s ORDER BY id LIMIT 101""",
                    (oid, after),
                )
            items = await rows.fetchall()
            for item in items:
                if item["phase"] == "requested":
                    item["detail"] = readable_inventory(item["detail"])
            return {"items": items[:100], "more": len(items) > 100}

    return api
