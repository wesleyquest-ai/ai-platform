"""Portal-owned identities and project grants. GitOps owns the active catalog."""

from contextlib import nullcontext
from pathlib import Path
from typing import Literal

from fastapi import HTTPException
from psycopg import AsyncConnection
from psycopg.rows import dict_row
from psycopg_pool import AsyncConnectionPool
from pydantic import BaseModel, ConfigDict, Field

Role = Literal["owner", "developer", "viewer"]


class Member(BaseModel):
    id: str
    username: str
    role: Role


class Edit(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["add", "update", "remove"]
    username: str = Field(min_length=1, max_length=255)
    member_id: str | None = None
    role: Role = "viewer"
    previous: Role | None = None


async def register(conn: AsyncConnection, issuer: str, subject: str, username: str):
    await conn.execute(
        """INSERT INTO portal_users (issuer,subject,username,last_login_at)
        VALUES (%s,%s,%s,clock_timestamp())
        ON CONFLICT (issuer,subject) DO UPDATE SET username=EXCLUDED.username,
        last_login_at=EXCLUDED.last_login_at""",
        (issuer, subject, username),
    )


def migrations():
    return sorted(Path(__file__).parent.glob("[0-9]*.sql"))


async def applied_versions(conn: AsyncConnection) -> set[str]:
    rows = await conn.execute("SELECT version FROM portal_migrations")
    return {row["version"] for row in await rows.fetchall()}


async def apply_migrations(conn: AsyncConnection):
    # Serialize startup across replicas in the caller's transaction.
    await conn.execute("SELECT pg_advisory_xact_lock(61059001)")
    await conn.execute("CREATE TABLE IF NOT EXISTS portal_migrations (version text PRIMARY KEY)")
    paths = migrations()
    applied = await applied_versions(conn)
    pending = [path for path in paths if path.name not in applied]
    for path in pending:
        await conn.execute(path.read_text())
        await conn.execute("INSERT INTO portal_migrations VALUES (%s)", (path.name,))
    if pending:
        missing = {path.name for path in paths} - await applied_versions(conn)
        if missing:
            raise RuntimeError(f"Missing portal migrations: {sorted(missing)}")


class Memberships:
    def __init__(self, url: str, issuer: str):
        self.issuer = issuer
        self.pool = AsyncConnectionPool(
            url,
            open=False,
            min_size=1,
            max_size=5,
            timeout=5,
            kwargs={"connect_timeout": 5, "row_factory": dict_row, "options": "-c statement_timeout=8000"},
        )

    async def open(self):
        await self.pool.open(wait=True, timeout=15)
        async with self.pool.connection() as conn:
            await apply_migrations(conn)

    async def check_identity(self):
        """Reject an accidental issuer change before starting any reconciliation."""
        async with self.pool.connection() as conn:
            result = await conn.execute(
                """SELECT EXISTS(SELECT FROM portal_users WHERE issuer<>%s)
                   OR EXISTS(SELECT FROM project_members WHERE issuer<>%s) AS mismatch""",
                (self.issuer, self.issuer),
            )
            if (await result.fetchone())["mismatch"]:
                raise RuntimeError("Review OIDC issuer and workspace ownership before changing identity")

    async def login(self, subject: str, username: str):
        async with self.pool.connection() as conn:
            await register(conn, self.issuer, subject, username)

    async def roles(self, subject: str) -> dict[str, Role]:
        async with self.pool.connection() as conn:
            rows = await conn.execute(
                "SELECT project,role FROM project_members m WHERE issuer=%s AND subject=%s "
                "AND NOT EXISTS (SELECT 1 FROM project_deletions d WHERE d.issuer=m.issuer "
                "AND d.project=m.project)",
                (self.issuer, subject),
            )
            return {r["project"]: r["role"] async for r in rows}

    async def members(self, project: str, first: int, q: str = "", role: str = ""):
        async with self.pool.connection() as conn:
            rows = await conn.execute(
                """SELECT subject AS id,username,role
                FROM project_members JOIN portal_users USING(issuer,subject)
                WHERE issuer=%s AND project=%s
                  AND strpos(lower(username), lower(%s)) > 0 AND (%s='' OR role=%s)
                ORDER BY username,subject LIMIT 51 OFFSET %s""",
                (self.issuer, project, q, role, role, first),
            )
            return [Member.model_validate(r) async for r in rows]

    async def remove_deleted_grants(self, projects: set[str], *, connection=None):
        if not projects:
            return
        async with nullcontext(connection) if connection else self.pool.connection() as conn:
            await conn.execute(
                """UPDATE portal_registries SET config=jsonb_set(config,'{projects}',
                   (config->'projects') - %s::text[]), revision=revision+1
                   WHERE issuer=%s AND (config->'projects') ?| %s::text[]""",
                (sorted(projects), self.issuer, sorted(projects)),
            )
            await conn.execute(
                "DELETE FROM development_delivery WHERE issuer=%s AND project=ANY(%s)",
                (self.issuer, sorted(projects)),
            )
            # Concurrent replicas only audit the rows they actually removed.
            await conn.execute(
                """WITH removed AS (
                    DELETE FROM project_members WHERE issuer=%s AND project=ANY(%s)
                    RETURNING issuer,project,subject,role
                )
                INSERT INTO membership_events (issuer,project,subject,actor,old_role,new_role)
                SELECT issuer,project,subject,'system:project-deletion',role,NULL FROM removed""",
                (self.issuer, sorted(projects)),
            )

    async def edit(self, project: str, actor: str, admin: bool, edit: Edit):
        async with self.pool.connection() as conn:
            # Serialize changes across replicas, including owner demotions.
            await conn.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,0))", (project,))
            if await (
                await conn.execute(
                    "SELECT 1 FROM project_deletions WHERE issuer=%s AND project=%s", (self.issuer, project)
                )
            ).fetchone():
                raise HTTPException(409, "Project deletion has started.")
            if not admin:
                owner = await conn.execute(
                    """SELECT 1 FROM project_members
                    WHERE issuer=%s AND project=%s AND subject=%s AND role='owner'""",
                    (self.issuer, project, actor),
                )
                if not await owner.fetchone():
                    raise HTTPException(403, "Project owner access is required.")
            row = await conn.execute(
                """SELECT u.subject,m.role FROM portal_users u LEFT JOIN project_members m
                ON m.issuer=u.issuer AND m.subject=u.subject AND m.project=%s
                WHERE u.issuer=%s AND u.username=%s FOR SHARE OF u""",
                (project, self.issuer, edit.username),
            )
            target = await row.fetchone()
            if not target:
                raise HTTPException(404, "Unknown user. Ask them to sign in to the portal first.")
            if edit.action == "add":
                if target["role"]:
                    raise HTTPException(409, "User is already a member.")
            elif (
                not target["role"] or target["subject"] != edit.member_id or target["role"] != edit.previous
            ):
                raise HTTPException(409, "Membership changed. Refresh and try again.")
            old = target.get("role")
            new = None if edit.action == "remove" else edit.role
            if not admin and "owner" in (old, new):
                raise HTTPException(403, "Only platform administrators can change owner assignments.")
            if old == new:
                raise HTTPException(409, "Role has not changed.")
            key = (self.issuer, project, target["subject"])
            if new is None:
                await conn.execute(
                    "DELETE FROM project_members WHERE issuer=%s AND project=%s AND subject=%s", key
                )
            else:
                await conn.execute(
                    """INSERT INTO project_members VALUES (%s,%s,%s,%s)
                    ON CONFLICT (issuer,project,subject) DO UPDATE SET role=EXCLUDED.role""",
                    (*key, new),
                )
            await conn.execute(
                """INSERT INTO membership_events
                (issuer,project,subject,actor,old_role,new_role) VALUES (%s,%s,%s,%s,%s,%s)""",
                (*key, actor, old, new),
            )
