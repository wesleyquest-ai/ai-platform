from uuid import UUID

from fastapi import APIRouter, HTTPException, Query

from ..catalog import ProjectId
from .dependencies import Context


def router(ctx: Context):
    api = APIRouter(prefix="/service-operations")
    Viewer = ctx.viewer

    async def read(user, project=None, oid=None, offset=0, environment=None, service=None):
        if not user:
            raise HTTPException(401, "Sign in required.")
        store = ctx.auth.memberships
        if not store:
            return []
        allowed = [
            key for key in ctx.project_ids() if user.can_read(key) and (not project or project == key)
        ]
        owners = [key for key in allowed if user.admin or user.roles.get(key) == "owner"]
        columns = "id,project,environment,service,action,started_at"
        if oid:
            columns += ",actor,username,phase,updated_at,failure,revision,target,resources,events"
        elif service is not None:
            columns += ",updated_at,failure,revision,target"
        async with store.pool.connection() as conn:
            rows = await conn.execute(
                f"""SELECT {columns},
              CASE WHEN failure IS NOT NULL THEN 'Failed' WHEN phase='done' THEN 'Succeeded'
              ELSE 'Running' END AS status FROM service_operations
              WHERE issuer=%s AND ((%s AND (%s::text IS NULL OR project=%s))
                OR (project=ANY(%s) AND (actor=%s OR project=ANY(%s))))
              AND (%s::text IS NULL OR (environment=%s AND service=%s))
              AND (%s::uuid IS NULL OR id=%s)
              ORDER BY started_at DESC,id LIMIT 11 OFFSET %s""",
                (
                    store.issuer,
                    user.admin,
                    project,
                    project,
                    allowed,
                    user.id,
                    owners,
                    environment,
                    environment,
                    service,
                    oid,
                    oid,
                    offset,
                ),
            )
            return await rows.fetchall()

    @api.get("")
    async def history(
        user: Viewer, project: ProjectId | None = None, page: int = Query(1, ge=1, le=100000)
    ):
        rows = await read(user, project, offset=(page - 1) * 10)
        return {
            "items": [
                {
                    k: r[k]
                    for k in ("id", "project", "environment", "service", "action", "started_at", "status")
                }
                for r in rows[:10]
            ],
            "more": len(rows) > 10,
        }

    @api.get("/history")
    async def changes(
        user: Viewer,
        project: ProjectId,
        environment: str = Query(max_length=32),
        service: str = Query(max_length=128),
    ):
        rows = await read(user, project, environment=environment, service=service)
        fields = (
            "version",
            "release_notes",
            "model_name",
            "model_version",
            "repository",
            "previous",
            "digest",
            "cpu",
            "memory",
            "replicas",
            "port",
            "exposure",
            "before_cpu",
            "before_memory",
            "before_replicas",
            "before_exposure",
        )
        return {
            "items": [
                {
                    **{
                        k: r[k]
                        for k in (
                            "id",
                            "action",
                            "status",
                            "started_at",
                            "updated_at",
                            "revision",
                            "failure",
                        )
                    },
                    "target": {k: r["target"][k] for k in fields if r["target"].get(k) is not None},
                }
                for r in rows[:10]
            ]
        }

    @api.get("/{oid}")
    async def detail(user: Viewer, oid: UUID):
        rows = await read(user, oid=oid)
        if not rows:
            raise HTTPException(404, "Operation not found.")
        row = rows[0]
        events = row.pop("events")
        row["target"].pop("admin", None)
        row["target"].pop("first", None)
        return {"op": {**row, "kind": "service"}, "events": events}

    return api
