import csv
import io
import json
from datetime import datetime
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
        subject: str = Query("", max_length=512),
        project: str = Query("", max_length=100),
        env: Literal["", "dev", "prod"] = "",
        event: str = Query("", max_length=64),
        export: bool = False,
        start: datetime | None = None,
        end: datetime | None = None,
        boundary: datetime | None = None,
        boundary_id: str = Query("", max_length=64),
        direction: Literal["older", "newer"] = "older",
        category: str = Query("", max_length=50),
        days: Literal["1", "7", "30", "90", ""] = "",
    ):
        db = access(user)
        if any(t and not t.tzinfo for t in (start, end, boundary)) or (start and end and start >= end):
            raise HTTPException(422, "Choose a valid date range with a time zone.")
        if export or event:
            boundary = None
        newer = bool(boundary and direction == "newer")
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
                  jsonb_build_object('operation',id,'environment',environment,
                    'state',CASE WHEN phase='unconfirmed' OR failure IS NULL THEN phase ELSE 'failed' END),
                  started_at FROM activity_feed WHERE issuer=%(issuer)s AND kind='pipeline'
            ) SELECT l.*,coalesce(u.username,l.actor) AS username FROM log l LEFT JOIN portal_users u
              ON u.subject=l.actor AND u.issuer=%(issuer)s
              WHERE (%(category)s='' OR l.category=%(category)s)
              AND (%(project)s='' OR l.project=%(project)s)
              AND (%(env)s='' OR l.changes->>'environment'=%(env)s)
              AND (%(event)s='' OR l.id=%(event)s)
              AND (%(subject)s='' OR (l.category='membership' AND l.target=%(subject)s))
              AND (%(actor)s='' OR l.actor=%(actor)s)
              AND (%(days)s=0 OR occurred_at>=now()-make_interval(days=>%(days)s))
              AND (%(start)s::timestamptz IS NULL OR occurred_at >= %(start)s)
              AND (%(end)s::timestamptz IS NULL OR occurred_at < %(end)s)
              AND (%(boundary)s::timestamptz IS NULL OR
                CASE WHEN %(newer)s THEN (occurred_at,id) > (%(boundary)s,%(boundary_id)s)
                ELSE (occurred_at,id) < (%(boundary)s,%(boundary_id)s) END)
              AND strpos(lower(concat_ws(' ',category,action,target,project,username,actor)),
                      lower(%(q)s))>0
              ORDER BY CASE WHEN %(newer)s THEN occurred_at END ASC,
                CASE WHEN %(newer)s THEN id END ASC, occurred_at DESC,id DESC
              LIMIT %(limit)s OFFSET %(offset)s""",
                dict(
                    issuer=db.issuer,
                    q=q.strip(),
                    category=category,
                    actor=actor,
                    subject=subject,
                    days=int(days or 0),
                    start=start,
                    end=end,
                    boundary=boundary,
                    boundary_id=boundary_id,
                    newer=newer,
                    offset=0 if export or event or boundary else (page - 1) * size,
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
            more = newer or len(items) > size
            if newer:
                items = list(reversed(items[:size]))
            names = {value for value in (subject, actor) if value}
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
            groups = await conn.execute(
                "SELECT EXISTS(SELECT 1 FROM portal_audit WHERE issuer=%s AND category='group') AS present",
                (db.issuer,),
            )
            return {
                "items": items[:size],
                "more": more,
                "users": users,
                "has_group_history": (await groups.fetchone())["present"],
            }

    @api.get("/admin/report")
    async def report(user: Viewer, days: Literal["7", "30", "90"] = "30"):
        db = access(user)
        async with db.pool.connection() as conn:
            rows = await conn.execute(
                """WITH period AS (
                    SELECT date_trunc('milliseconds', now()) AS as_of
                ), observations AS (
                    SELECT as_of,project,phase,failure,resource,
                        floor(extract(epoch FROM (as_of-started_at))/86400)::int AS bucket
                    FROM activity_feed CROSS JOIN period
                    WHERE issuer=%s AND started_at<=as_of
                        AND started_at>as_of-make_interval(hours=>%s)
                )
                SELECT as_of,project,bucket,count(*) AS total,
                    count(*) FILTER (WHERE phase IN ('done','verified') AND failure IS NULL) AS succeeded,
                    count(*) FILTER (WHERE failure IS NOT NULL AND phase<>'unconfirmed') AS failed,
                    count(*) FILTER (WHERE phase='unconfirmed') AS unconfirmed,
                    count(*) FILTER (WHERE resource='deployment') AS deployments,
                    count(*) FILTER (WHERE resource='workspace') AS workspaces
                FROM observations
                GROUP BY as_of, GROUPING SETS ((project),(bucket))
                ORDER BY failed DESC,total DESC,project""",
                (db.issuer, int(days) * 24),
            )
            items = []
            buckets = {}
            as_of = None
            for item in await rows.fetchall():
                as_of = item.pop("as_of")
                bucket = item.pop("bucket")
                if bucket is None:
                    items.append(item)
                else:
                    buckets[bucket] = item
            series = []
            for index in reversed(range(int(days))):
                r = buckets.get(index, {})
                counts = {k: r.get(k, 0) for k in ("succeeded", "failed", "unconfirmed")}
                series.append({**counts, "running": r.get("total", 0) - sum(counts.values())})
            return {
                "items": items,
                "trend": [sum(values.values()) for values in series],
                "series": series,
                "as_of": as_of,
            }

    return api
