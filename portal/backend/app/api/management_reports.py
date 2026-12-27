import csv
import io
import json
from typing import Literal

from fastapi import APIRouter, HTTPException, Query, Response

from .dependencies import Context


def audit_csv(items):
    stream = io.StringIO()
    writer = csv.writer(stream, quoting=csv.QUOTE_ALL)
    fields = (
        "occurred_at",
        "category",
        "action",
        "target",
        "project",
        "environment",
        "username",
        "actor",
        "id",
        "changes",
    )
    writer.writerow(fields)

    def safe(value):
        if value is None:
            return ""
        text = str(value)
        if text.lstrip().startswith(("=", "+", "-", "@", "＝", "＋", "－", "＠")) or text.startswith(
            ("\t", "\r", "\n")
        ):
            return "'" + text
        return text

    for item in items:
        record = {
            **item,
            "environment": item["changes"].get("environment"),
            "occurred_at": item["occurred_at"].isoformat(),
            "changes": json.dumps(item["changes"], ensure_ascii=False),
        }
        writer.writerow([safe(record[k]) for k in fields])
    return Response(
        content=stream.getvalue().encode("utf-8-sig"),
        media_type="text/csv",
        headers={"Cache-Control": "no-store", "Content-Disposition": 'attachment; filename="audit.csv"'},
    )


def router(ctx: Context, access):
    api = APIRouter()
    Viewer = ctx.viewer

    @api.get("/admin/audit")
    async def history(
        user: Viewer,
        page: int = Query(1, ge=1, le=100000),
        size: int = Query(50, ge=1, le=50),
        q: str = Query("", max_length=100),
        actor: str = Query("", max_length=512),
        project: str = Query("", max_length=100),
        env: Literal["", "dev", "prod"] = "",
        event: str = Query("", max_length=64),
        export: bool = False,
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
                  jsonb_build_object('operation',id,'environment',environment,
                     'state',CASE WHEN failure IS NULL THEN phase
                     ELSE 'failed' END),
                  started_at FROM portal_activity WHERE issuer=%(issuer)s
                UNION ALL SELECT 'p-'||id,actor,resource,action,service,project,
                  jsonb_build_object('operation',id,'environment',environment,'state',phase),
                  started_at FROM activity_feed WHERE issuer=%(issuer)s AND kind='pipeline'
            ) SELECT l.*,coalesce(u.username,l.actor) AS username FROM log l LEFT JOIN portal_users u
              ON u.subject=l.actor AND u.issuer=%(issuer)s
              WHERE (%(category)s='' OR l.category=%(category)s)
              AND (%(project)s='' OR l.project=%(project)s)
              AND (%(env)s='' OR l.changes->>'environment'=%(env)s)
              AND (%(event)s='' OR l.id=%(event)s)
              AND (%(actor)s='' OR l.actor=%(actor)s)
              AND (%(days)s=0 OR occurred_at>=now()-make_interval(days=>%(days)s))
              AND strpos(lower(concat_ws(' ',category,action,target,project,username,actor)),
                      lower(%(q)s))>0
              ORDER BY occurred_at DESC,id LIMIT %(limit)s OFFSET %(offset)s""",
                dict(
                    issuer=db.issuer,
                    q=q.strip(),
                    category=category,
                    actor=actor,
                    days=int(days or 0),
                    offset=0 if export or event else (page - 1) * size,
                    project=project,
                    env=env,
                    event=event,
                    limit=5001 if export else size + 1,
                ),
            )
            items = await rows.fetchall()
            if export:
                if len(items) > 5000:
                    raise HTTPException(422, "Over 5,000 events. Narrow the filters and export again.")
                return audit_csv(items)
            names = set()
            for item in items[:size]:
                if item["category"] == "membership":
                    names.add(item["target"])
                if item["category"] == "group":
                    for key in ("before", "after"):
                        names.update(item["changes"].get(key, {}).get("subjects", []))
            users = {}
            if names:
                result = await conn.execute(
                    "SELECT subject,username FROM portal_users WHERE issuer=%s AND subject=ANY(%s)",
                    (db.issuer, list(names)),
                )
                users = {r["subject"]: r["username"] for r in await result.fetchall()}
            return {"items": items[:size], "more": len(items) > size, "users": users}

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
