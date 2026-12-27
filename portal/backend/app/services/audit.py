"""Write only explicitly selected, non-secret fields."""

from psycopg.types.json import Jsonb


async def record(conn, issuer, actor, category, action, target, project=None, **changes):
    await conn.execute(
        """INSERT INTO portal_audit(issuer,actor,category,action,target,project,changes)
           VALUES(%s,%s,%s,%s,%s,%s,%s)""",
        (issuer, actor, category, action, target, project, Jsonb(changes)),
    )
