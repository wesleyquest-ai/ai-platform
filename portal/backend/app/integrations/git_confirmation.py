"""Correlate a single Git write with its durable Portal operation."""

from contextlib import contextmanager
from contextvars import ContextVar
from uuid import uuid4

from fastapi import HTTPException

_operation = ContextVar("git_operation", default=None)


@contextmanager
def operation(oid):
    token = _operation.set(oid)
    try:
        yield
    finally:
        _operation.reset(token)


def trailer(oid):
    return f"Portal-Operation: {oid}"


class Unconfirmed(HTTPException):
    def __init__(self):
        super().__init__(502, "GitOps commit unconfirmed. Check main before retrying.")


async def submit(remote, head, updates, headline, body):
    marker = trailer(_operation.get() or uuid4())
    try:
        return await remote.send(head, updates, headline, body + "\n\n" + marker)
    except Unconfirmed:
        # Never replay a mutation. A different tip could already supersede this change.
        try:
            revision = await remote.confirm(marker, head)
        except Exception:
            revision = None
        if revision:
            return {"commit": revision, "url": remote.commit_url + revision}
        raise


async def guard(conn, issuer, project, env=None, service=None):
    # Serialize only admission. The committed row protects the remote write across replicas.
    key = f"git:{issuer}:{project}:{env}:{service}"
    await conn.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,0))", (key,))
    if service:
        pending = await conn.execute(
            """SELECT 1 FROM service_operations WHERE issuer=%s AND project=%s
            AND environment=%s AND service=%s AND phase='commit' AND failure IS NULL LIMIT 1""",
            (issuer, project, env, service),
        )
    else:
        pending = await conn.execute(
            """SELECT 1 FROM project_changes WHERE issuer=%s AND project=%s
            AND phase='commit' AND failure IS NULL LIMIT 1""",
            (issuer, project),
        )
    if await pending.fetchone():
        raise HTTPException(409, "Another GitOps request is pending. Check activity before retrying.")
