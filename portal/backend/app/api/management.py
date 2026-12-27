"""Portal administration. Identity and platform administrator grants remain in Keycloak."""

from typing import Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field

from .. import catalog
from ..services import audit
from . import management_reports
from .dependencies import Context


class Group(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(pattern=r"^[a-z][a-z0-9-]{0,39}$")
    project: catalog.ProjectId
    role: Literal["developer", "viewer"]
    subjects: list[str] = Field(max_length=500)
    revision: UUID | None = None
    remove: bool = False


def router(ctx: Context):
    api = APIRouter()
    Viewer = ctx.viewer

    def access(user, request=None):
        ctx.require_operator(user)
        if request and (not ctx.auth.origin or request.headers.get("origin") != ctx.auth.origin):
            raise HTTPException(403, "Invalid request origin.")
        if not ctx.auth.memberships:
            raise HTTPException(503, "Portal database unavailable.")
        return ctx.auth.memberships

    @api.get("/admin/directory")
    async def directory(
        user: Viewer,
        page: int = Query(1, ge=1, le=100000),
        q: str = Query("", max_length=100),
        project: catalog.ProjectId | None = None,
        role: Literal["viewer", "developer", "owner", ""] = "",
        include_groups: bool = True,
    ):
        db = access(user)
        async with db.pool.connection() as conn:
            users = await conn.execute(
                """WITH page AS (
                   SELECT issuer,subject,username FROM portal_users a WHERE issuer=%s
                     AND strpos(lower(username),lower(%s))>0
                     AND (%s OR EXISTS (SELECT 1 FROM effective_members e
                         WHERE e.issuer=a.issuer AND e.subject=a.subject AND (%s='' OR e.project=%s)
                           AND (%s='' OR e.role=%s)))
                   ORDER BY username,subject LIMIT 51 OFFSET %s
                )
                SELECT u.subject AS id,u.username,
                coalesce(jsonb_object_agg(m.project,m.role) FILTER (WHERE m.project IS NOT NULL),'{}') roles
                FROM page u LEFT JOIN effective_members m USING(issuer,subject)
                GROUP BY u.subject,u.username ORDER BY u.username,u.subject""",
                (
                    db.issuer,
                    q.strip(),
                    not project and not role,
                    project or "",
                    project or "",
                    role,
                    role,
                    (page - 1) * 50,
                ),
            )
            items = await users.fetchall()
            if not include_groups:
                return {"users": items[:50], "more": len(items) > 50, "groups": []}
            groups = await conn.execute(
                """SELECT name,project,role,subjects,revision FROM portal_groups
                WHERE issuer=%s ORDER BY name""",
                (db.issuer,),
            )
            return {"users": items[:50], "more": len(items) > 50, "groups": await groups.fetchall()}

    @api.post("/admin/groups")
    async def group(user: Viewer, request: Request, edit: Group):
        db = access(user, request)
        if edit.project not in ctx.definitions():
            raise HTTPException(404, "Unknown project.")
        async with db.pool.connection() as conn:
            await conn.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,0))", (edit.project,))
            if await (
                await conn.execute(
                    "SELECT 1 FROM project_deletions WHERE issuer=%s AND project=%s",
                    (db.issuer, edit.project),
                )
            ).fetchone():
                raise HTTPException(409, "Project is being deleted.")
            old = await (
                await conn.execute(
                    """SELECT project,revision,subjects,role FROM portal_groups
                WHERE issuer=%s AND name=%s FOR UPDATE""",
                    (db.issuer, edit.name),
                )
            ).fetchone()
            if (old and (old["revision"] != edit.revision or old["project"] != edit.project)) or (
                not old and (edit.revision or edit.remove)
            ):
                raise HTTPException(409, "Group changed. Refresh and review again.")
            before = {k: old[k] for k in ("subjects", "role")} if old else {}
            after = {}
            if edit.remove:
                await conn.execute(
                    "DELETE FROM portal_groups WHERE issuer=%s AND name=%s", (db.issuer, edit.name)
                )
            else:
                subjects = sorted(set(edit.subjects))
                found = await conn.execute(
                    "SELECT subject FROM portal_users WHERE issuer=%s AND subject=ANY(%s)",
                    (db.issuer, subjects),
                )
                if len(await found.fetchall()) != len(subjects):
                    raise HTTPException(422, "Select existing portal users.")
                after = {"role": edit.role, "subjects": subjects}
                if old:
                    await conn.execute(
                        """UPDATE portal_groups SET role=%s,subjects=%s,revision=gen_random_uuid()
                    WHERE issuer=%s AND name=%s""",
                        (edit.role, subjects, db.issuer, edit.name),
                    )
                else:
                    result = await conn.execute(
                        """INSERT INTO portal_groups(issuer,name,project,role,subjects)
                    VALUES(%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING""",
                        (db.issuer, edit.name, edit.project, edit.role, subjects),
                    )
                    if not result.rowcount:
                        raise HTTPException(409, "Group name already taken.")
            await audit.record(
                conn,
                db.issuer,
                user.id,
                "group",
                "delete" if edit.remove else "update" if old else "create",
                edit.name,
                edit.project,
                before=before,
                after=after,
            )
        return {"saved": True}

    api.include_router(management_reports.router(ctx, access))
    return api
