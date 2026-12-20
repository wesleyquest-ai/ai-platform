"""Persist one transition per transaction. A locked row belongs to one replica."""

import asyncio
import logging
from datetime import UTC, datetime
from typing import Literal

from fastapi import HTTPException
from kubernetes.client.exceptions import ApiException
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict

from .. import catalog
from ..integrations import drain, gitops, trace

log = logging.getLogger(__name__)
NEXT = {"freeze": "drain", "drain": "release", "release": "purge", "purge": "verify", "verify": "done"}


class Confirm(BaseModel):
    model_config = ConfigDict(extra="forbid")
    confirmation: catalog.ProjectId
    previous: catalog.Definition
    uid: str
    stop_workloads: Literal[True]
    storage: dict[str, dict[str, str]] | None = None


async def event(conn, issuer, key, actor, phase, detail=None, revision=None, calls=None):
    await conn.execute(
        """INSERT INTO deletion_events (issuer,project,actor,phase,detail,revision,calls,occurred_at)
        VALUES (%s,%s,%s,%s,%s,%s,%s,clock_timestamp())""",
        (issuer, key, actor, phase, detail, revision, Jsonb(calls or [])),
    )


async def enqueue(store, key, actor, confirm, settings, projects):
    if confirm.confirmation != key or confirm.previous.id != key:
        raise HTTPException(422, "Type the exact project ID.")
    if projects.get(key) != confirm.previous:
        raise gitops.conflict()
    if not settings.gitops_repository or not settings.gitops_write_token:
        raise HTTPException(503, "GitOps writes are disabled.")
    try:
        report = await asyncio.to_thread(drain.preview, key, settings)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(503, "Cannot verify namespace and storage.") from exc
    approved = report.get("storage", {})
    if report["claims"] or report["uid"] != confirm.uid or approved != (confirm.storage or {}):
        raise HTTPException(409, "Storage or namespace changed. Refresh before deleting.")
    async with store.pool.connection() as conn:
        await conn.execute("SELECT pg_advisory_xact_lock(61059002)")
        pending = await conn.execute(
            "SELECT project FROM project_deletions WHERE issuer=%s", (store.issuer,)
        )
        existing = {r["project"] async for r in pending}
        if key in existing:
            raise HTTPException(409, "Deletion already recorded. See deletion history.")
        if len(projects.keys() - existing) <= 1:
            raise HTTPException(409, "Automatic deletion of the last project is disabled.")
        await conn.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,0))", (key,))
        inserted = await conn.execute(
            """INSERT INTO project_deletions
            (issuer,project,actor,namespace_uid,definition,phase,storage_approval)
            VALUES (%s,%s,%s,%s,%s,'freeze',%s)
            RETURNING operation_id""",
            (store.issuer, key, actor, confirm.uid, Jsonb(confirm.previous.model_dump()), Jsonb(approved)),
        )
        await event(
            conn,
            store.issuer,
            key,
            actor,
            "requested",
            ", ".join(
                f"{kind.replace('_', ' ')} × {count}"
                for kind, count in {**report["workloads"], "approved PVC": len(approved)}.items()
                if count
            )
            or "No workloads",
        )
        return {
            "project": key,
            "state": "Deleting",
            "operation_id": (await inserted.fetchone())["operation_id"],
        }


async def history(store):
    async with store.pool.connection() as conn:
        jobs = await conn.execute(
            """SELECT project,actor,phase,failure,revision,attempts,updated_at,
            CASE WHEN failure IS NOT NULL THEN 'DeleteFailed' WHEN phase='done' THEN 'Deleted'
            ELSE 'Deleting' END AS state FROM project_deletions WHERE issuer=%s
            ORDER BY (phase='done'),updated_at DESC""",
            (store.issuer,),
        )
        events = await conn.execute(
            """SELECT project,actor,phase,detail,revision,occurred_at
            FROM deletion_events WHERE issuer=%s ORDER BY id DESC LIMIT 100""",
            (store.issuer,),
        )
        return {"jobs": await jobs.fetchall(), "events": await events.fetchall()}


async def retry(store, key, actor):
    async with store.pool.connection() as conn:
        row = await conn.execute(
            """UPDATE project_deletions SET failure=NULL,attempts=attempts+1,
            updated_at=now(),deadline=now()+interval '15 minutes'
            WHERE issuer=%s AND project=%s AND failure IS NOT NULL AND phase!='done' RETURNING phase""",
            (store.issuer, key),
        )
        if not await row.fetchone():
            raise HTTPException(409, "Only failed deletions can be retried.")
        await event(conn, store.issuer, key, actor, "retry")
    return {"project": key, "state": "Deleting"}


async def advance(job, settings):
    key, phase = job["project"], job["phase"]
    projects = catalog.read(settings.projects_file)
    removed = key not in projects and key in catalog.deleted(settings.projects_file)
    if phase == "purge" and removed:
        return "verify", None
    if phase == "verify" and not removed:
        return phase, None
    previous = catalog.Definition.model_validate(job["definition"])
    if phase != "verify" and projects.get(key) != previous:
        raise gitops.conflict()
    if not await asyncio.to_thread(drain.observe, settings, job):
        return phase, None
    if phase in ("drain", "verify"):
        return NEXT[phase], None
    if not settings.gitops_repository or not settings.gitops_write_token:
        raise HTTPException(503, "GitOps writer missing.")
    change = catalog.Change(action="purge", id=key, confirmation=key, previous=previous)
    receipt = await gitops.commit(
        change,
        projects,
        settings.gitops_repository,
        settings.gitops_write_token,
        job["actor"],
        gitlab_url=settings.gitops_web_url if settings.gitops_provider == "gitlab" else None,
        expected_reserve=None,
        step=phase,
    )
    return NEXT[phase], receipt["commit"]


async def tick(store, settings):
    async with store.pool.connection() as conn:
        cursor = await conn.execute(
            """SELECT * FROM project_deletions WHERE issuer=%s
            AND phase!='done' AND failure IS NULL ORDER BY updated_at LIMIT 1 FOR UPDATE SKIP LOCKED""",
            (store.issuer,),
        )
        job = await cursor.fetchone()
        if not job:
            return
        phase, key = job["phase"], job["project"]
        failure = revision = None
        calls = []
        try:
            if datetime.now(UTC) > job["deadline"]:
                raise HTTPException(
                    409, "Timed out. Inspect Argo CD sync, workload termination and finalizers."
                )
            with trace.capture() as calls:
                phase, revision = await advance(job, settings)
        except HTTPException as exc:
            failure = str(exc.detail)
        except ApiException as exc:
            failure = f"Kubernetes API returned {exc.status}. Check access and project resources."
        except Exception as exc:
            failure = f"Deletion paused ({type(exc).__name__}). Inspect the cluster before retrying."
        if phase == "done":
            await store.remove_deleted_grants({key}, connection=conn)
        if failure or phase != job["phase"]:
            await event(conn, store.issuer, key, "system:deletion", phase, failure, revision, calls)
        elif any(c["method"] == "DELETE" for c in calls):
            await event(conn, store.issuer, key, "system:deletion", "stopping", calls=calls)
        await conn.execute(
            """UPDATE project_deletions SET phase=%s, failure=%s,updated_at=clock_timestamp(),
            revision=coalesce(%s,revision),deadline=CASE WHEN phase<>%s THEN now()+interval '15 minutes'
            ELSE deadline END WHERE issuer=%s AND project=%s""",
            (phase, failure, revision, phase, store.issuer, key),
        )


async def worker(store, settings):
    while True:
        try:
            await tick(store, settings)
        except Exception as exc:
            log.warning("Deletion worker deferred (%s)", type(exc).__name__)
        await asyncio.sleep(5)
