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
        unassigned: bool = False,
    ):
        db = access(user)
        async with db.pool.connection() as conn:
            users = await conn.execute(
                """WITH active AS NOT MATERIALIZED (
                    SELECT e.* FROM effective_members e WHERE e.issuer=%s
                    AND NOT EXISTS (SELECT 1 FROM project_deletions d
                        WHERE d.issuer=e.issuer AND d.project=e.project)
                ), page AS (
                   SELECT issuer,subject,username,last_login_at FROM portal_users a WHERE issuer=%s
                     AND strpos(lower(username),lower(%s))>0
                     AND (NOT %s OR NOT EXISTS (SELECT 1 FROM active e
                           WHERE e.issuer=a.issuer AND e.subject=a.subject))
                     AND (%s OR EXISTS (SELECT 1 FROM active e
                         WHERE e.issuer=a.issuer AND e.subject=a.subject AND (%s='' OR e.project=%s)
                           AND (%s='' OR e.role=%s)))
                   ORDER BY username,subject LIMIT 51 OFFSET %s
                )
                SELECT u.subject AS id,u.username,u.last_login_at,
                coalesce(jsonb_object_agg(m.project,m.role) FILTER (WHERE m.project IS NOT NULL),'{}') roles
                FROM page u LEFT JOIN active m USING(issuer,subject)
                GROUP BY u.subject,u.username,u.last_login_at ORDER BY u.username,u.subject""",
                (
                    db.issuer,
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
            if not include_groups:
                exists = await conn.execute(
                    "SELECT EXISTS(SELECT 1 FROM portal_groups WHERE issuer=%s) AS present", (db.issuer,)
                )
                return {
                    "users": items[:50],
                    "more": len(items) > 50,
                    "groups": [],
                    "has_groups": (await exists.fetchone())["present"],
                }
            groups = await conn.execute(
                """SELECT name,project,role,subjects,revision FROM portal_groups
                WHERE issuer=%s ORDER BY name""",
                (db.issuer,),
            )
            return {"users": items[:50], "more": len(items) > 50, "groups": await groups.fetchall()}

    @api.get("/admin/directory/access")
    async def grants(user: Viewer, subject: str = Query(min_length=1, max_length=512)):
        db = access(user)
        async with db.pool.connection() as conn:
            account = await (
                await conn.execute(
                    "SELECT username,last_login_at FROM portal_users WHERE issuer=%s AND subject=%s",
                    (db.issuer, subject),
                )
            ).fetchone()
            if not account:
                raise HTTPException(404, "User unavailable.")
            rows = await conn.execute(
                """
                SELECT e.project,e.role,m.role AS direct,
                       coalesce(jsonb_agg(jsonb_build_object('name',g.name,'role',g.role) ORDER BY g.name)
                       FILTER (WHERE g.name IS NOT NULL),'[]') AS groups
                FROM effective_members e LEFT JOIN project_members m USING(issuer,project,subject)
                LEFT JOIN portal_groups g ON g.issuer=e.issuer AND g.project=e.project
                     AND g.subjects @> ARRAY[e.subject]
                WHERE e.issuer=%s AND e.subject=%s
                  AND NOT EXISTS (SELECT 1 FROM project_deletions d
                    WHERE d.issuer=e.issuer AND d.project=e.project)
                GROUP BY e.project,e.role,m.role ORDER BY e.project
            """,
                (db.issuer, subject),
            )
            return {**account, "projects": await rows.fetchall()}

    @api.get("/admin/groups/{name}/access")
    async def impact(name: str, user: Viewer):
        db = access(user)
        async with db.pool.connection() as conn:
            group = await (
                await conn.execute(
                    "SELECT project,revision,subjects FROM portal_groups WHERE issuer=%s AND name=%s",
                    (db.issuer, name),
                )
            ).fetchone()
            if not group:
                raise HTTPException(404, "Group unavailable.")
            rows = await conn.execute(
                """
                WITH remaining AS (
                    SELECT subject, role FROM project_members
                    WHERE issuer=%(issuer)s AND project=%(project)s
                    UNION ALL
                    SELECT unnest(subjects),role FROM portal_groups
                    WHERE issuer=%(issuer)s AND project=%(project)s AND name<>%(name)s
                )
                SELECT s.subject,coalesce(u.username,s.subject) username,
                  CASE WHEN bool_or(r.role='owner') THEN 'owner'
                       WHEN bool_or(r.role='developer') THEN 'developer'
                       WHEN bool_or(r.role='viewer') THEN 'viewer' END AS remaining
                FROM unnest(%(subjects)s::text[]) s(subject)
                LEFT JOIN portal_users u ON u.issuer=%(issuer)s AND u.subject=s.subject
                LEFT JOIN remaining r ON r.subject=s.subject
                GROUP BY s.subject,u.username ORDER BY username,s.subject
            """,
                dict(issuer=db.issuer, name=name, **group),
            )
            return {"revision": group["revision"], "members": await rows.fetchall()}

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
