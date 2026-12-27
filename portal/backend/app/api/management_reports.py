from typing import Literal

from fastapi import APIRouter, Query

from .dependencies import Context


def router(ctx: Context, access):
    api = APIRouter()
    Viewer = ctx.viewer

    @api.get("/admin/audit")
    async def history(
        user: Viewer,
        page: int = Query(1, ge=1, le=100000),
        q: str = Query("", max_length=100),
        actor: str = Query("", max_length=512),
        category: str = Query("", max_length=50),
        days: Literal["1", "7", "30", "90", ""] = "",
    ):
        db = access(user)
        async with db.pool.connection() as conn:
            rows = await conn.execute(
                """WITH log AS (
                SELECT id::text,actor,category,action,target,project,changes,occurred_at FROM portal_audit
                  WHERE issuer=%(issuer)s
                UNION ALL SELECT 'm-'||id,actor,'membership','change',subject,project,
                  jsonb_build_object('from',old_role,'to',new_role),occurred_at
                  FROM membership_events WHERE issuer=%(issuer)s
                UNION ALL SELECT 'o-'||id,actor,resource,action,coalesce(workspace,service,project),project,
                  jsonb_build_object('operation',id,'state',CASE WHEN failure IS NULL THEN phase
                     ELSE 'failed' END),
                  started_at FROM portal_activity WHERE issuer=%(issuer)s
                UNION ALL SELECT 'p-'||id,actor,resource,action,service,project,
                  jsonb_build_object('operation',id,'environment',environment,'state',phase),
                  started_at FROM activity_feed WHERE issuer=%(issuer)s AND kind='pipeline'
            ) SELECT l.*,coalesce(u.username,l.actor) AS username FROM log l LEFT JOIN portal_users u
              ON u.subject=l.actor AND u.issuer=%(issuer)s
              WHERE (%(category)s='' OR l.category=%(category)s)
              AND (%(actor)s='' OR l.actor=%(actor)s)
              AND (%(days)s=0 OR occurred_at>=now()-make_interval(days=>%(days)s))
              AND strpos(lower(concat_ws(' ',category,action,target,project,username,actor)),
                      lower(%(q)s))>0
              ORDER BY occurred_at DESC,id LIMIT 51 OFFSET %(offset)s""",
                dict(
                    issuer=db.issuer,
                    q=q.strip(),
                    category=category,
                    actor=actor,
                    days=int(days or 0),
                    offset=(page - 1) * 50,
                ),
            )
            items = await rows.fetchall()
            return {"items": items[:50], "more": len(items) > 50}

    @api.get("/admin/report")
    async def report(user: Viewer, days: Literal["7", "30", "90"] = "30"):
        db = access(user)
        async with db.pool.connection() as conn:
            rows = await conn.execute(
                """SELECT project,count(*) AS total,
                count(*) FILTER (WHERE failure IS NOT NULL AND phase<>'unconfirmed') AS failed,
                count(*) FILTER (WHERE phase='unconfirmed') AS unconfirmed,
                count(*) FILTER (WHERE phase IN ('done','verified') AND failure IS NULL) AS succeeded,
                count(*) FILTER (WHERE resource='deployment') AS deployments,
                count(*) FILTER (WHERE resource='workspace') AS workspaces
                FROM activity_feed WHERE issuer=%s AND started_at>=now()-make_interval(days=>%s)
                GROUP BY project ORDER BY failed DESC,total DESC,project""",
                (db.issuer, int(days)),
            )
            return {"items": await rows.fetchall()}

    return api
