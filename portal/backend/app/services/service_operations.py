"""Persist safe service milestones independently of browser and Application lifetimes."""

import asyncio
import logging
import re

import httpx
from fastapi import HTTPException
from kubernetes import client
from kubernetes.utils.quantity import parse_quantity
from psycopg.types.json import Jsonb

from ..integrations import deployments, git_confirmation, gitops, service_runtime
from ..integrations.kubernetes import _TIMEOUT, _core_api, _pages

logger = logging.getLogger(__name__)


async def record(conn, oid, phase, message, revision=None, failed=False):
    await conn.execute(
        """UPDATE service_operations SET phase=%s, revision=coalesce(%s,revision),
        failure=%s, updated_at=clock_timestamp(), checked_at=clock_timestamp(),
        events=events || jsonb_build_object('id',jsonb_array_length(events)+1,
        'phase',%s::text,'occurred_at',clock_timestamp(),'detail',%s::text,
        'revision',%s::text,'calls','[]'::jsonb) WHERE id=%s""",
        (phase, revision, message if failed else None, phase, message, revision, oid),
    )


async def track(ctx, user, project, env, name, action, target, submit):
    if not re.fullmatch(r"[a-z](?:[a-z0-9-]*[a-z0-9])?", name) or len(f"{project}-{name}-{env}") > 63:
        raise HTTPException(422, "Invalid service.")
    store = ctx.auth.memberships
    async with store.pool.connection() as conn:
        await git_confirmation.guard(conn, store.issuer, project, env, name)
        row = await conn.execute(
            """INSERT INTO service_operations
            (issuer,actor,username,project,environment,service,action,target)
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
            (store.issuer, user.id, user.name, project, env, name, action, Jsonb(target)),
        )
        oid = (await row.fetchone())["id"]
        await record(conn, oid, "access", "Project access and target name checked")
        await record(conn, oid, "commit", "Checking service and GitOps changes")
    try:
        with git_confirmation.operation(oid):
            result = await submit()
    except git_confirmation.Unconfirmed:
        async with store.pool.connection() as conn:
            await record(conn, oid, "commit", "GitOps response lost. Checking main without resubmitting.")
        raise
    except Exception as exc:
        reason = "Could not confirm the request. Check GitOps before retrying."
        if isinstance(exc, HTTPException) and isinstance(exc.__cause__, client.ApiException):
            reason = "Kubernetes API unavailable. Check cluster access and service resources."
        elif isinstance(exc, HTTPException) and str(exc.detail).startswith("Check Argo CD access."):
            reason = "Argo CD access check failed. No image change submitted."
        elif (
            isinstance(exc, HTTPException)
            and exc.detail == "GitOps unavailable. Check main before retrying."
        ):
            reason = "GitOps unavailable. Check main before retrying."
        elif isinstance(exc, HTTPException):
            reason = (
                f"Request failed (HTTP {exc.status_code}). Check the service and GitOps before retrying."
            )
            if exc.status_code == 409 and str(exc.detail).startswith("Insufficient quota for "):
                reason = str(exc.detail)
        async with store.pool.connection() as conn:
            await record(conn, oid, "commit", reason, failed=True)
        raise
    async with store.pool.connection() as conn:
        if runtime := {**result.pop("_runtime", {}), **result.pop("_before", {})}:
            await conn.execute(
                "UPDATE service_operations SET target=target || %s WHERE id=%s", (Jsonb(runtime), oid)
            )
        message = "Checking Argo CD"
        if not result.get("submitted", True):
            message = "Sync request unconfirmed. Check Argo CD before retrying."
        await record(conn, oid, "compare", message, result["revision"])
    return {**result, "operation_id": oid}


def matches(deployment, target):
    if "exposure" in target and deployments.exposure(deployment) != target["exposure"]:
        return False
    containers = deployment.spec.template.spec.containers
    digest = target.get("digest")
    if digest and not any(
        ("repository" not in target or c.name == "app")
        and c.image.endswith("@" + digest)
        and ("repository" not in target or c.image == target["repository"] + "@" + digest)
        for c in containers
    ):
        return False
    if "cpu" not in target:
        return True
    app = next((c for c in containers if c.name == "app"), None)
    if "runtime_digest" in target and (
        not app or service_runtime.deployed(app) != target["runtime_digest"]
    ):
        return False
    if target.get("readiness_path"):
        if not app or not app.readiness_probe or not app.readiness_probe.http_get:
            return False
        if app.readiness_probe.http_get.path != target["readiness_path"]:
            return False
    return bool(
        app
        and app.resources
        and deployment.spec.replicas == target["replicas"]
        and all(
            values
            and parse_quantity(values.get("cpu", "0")) == parse_quantity(f"{target['cpu']}m")
            and parse_quantity(values.get("memory", "0")) == parse_quantity(f"{target['memory']}Mi")
            for values in (app.resources.requests, app.resources.limits)
        )
    )


def observe(settings, job):
    project, env, name = job["project"], job["environment"], job["service"]
    ns = f"{project}-{env}"
    key = f"{project}-{name}-{env}"
    target = job["target"]
    with _core_api(settings.kubernetes_mode, settings.kubeconfig) as api:
        argo = client.CustomObjectsApi(api.api_client)
        try:
            app = argo.get_namespaced_custom_object(
                "argoproj.io",
                "v1alpha1",
                "argocd",
                "applications",
                key,
                _request_timeout=_TIMEOUT,
            )
        except client.ApiException as exc:
            if exc.status != 404:
                raise
            app = None
        row = deployments.service(app, {project}, settings.gitops_web_url) if app else None
        state = {"Application": "Absent" if not app else "Comparing"}
        if app:
            if not row or (target.get("uid") and app["metadata"]["uid"] != target["uid"]):
                return state, "Application identity changed. Review the current service."
            state["Application"] = row["sync"] + " · " + row["health"]
            for condition in row.get("conditions", []):
                if condition in ("ComparisonError", "InvalidSpecError", "SyncError"):
                    state["Argo CD"] = condition
                    break
            if app["metadata"].get("deletionTimestamp"):
                state["Application"] = "Deleting"
        if job["action"] == "register" and env == "prod":
            if "Argo CD" in state:
                return state, "compare"
            state["Deployment"] = "First deployment requires a separate action"
            return state, True if row and row["managed"] and row["revision"] and not app["metadata"].get(
                "deletionTimestamp"
            ) else "compare"
        apps = client.AppsV1Api(api.api_client)

        def find(method):
            return next((x for x in _pages(method, ns) if x.metadata.name == name), None)

        dep = find(apps.list_namespaced_deployment)
        svc = find(api.list_namespaced_service)
        pods = [
            p
            for p in _pages(api.list_namespaced_pod, ns)
            if (p.metadata.labels or {}).get("app.kubernetes.io/name") == name
        ]
        ready = sum(
            any(c.type == "Ready" and c.status == "True" for c in p.status.conditions or [])
            and not p.metadata.deletion_timestamp
            for p in pods
        )
        state.update(
            Deployment="Absent"
            if not dep
            else f"{dep.status.available_replicas or 0} / {dep.spec.replicas} available",
            Service="Present" if svc else "Absent",
            Pods=f"{ready} / {len(pods)} ready" if pods else "Absent",
        )
        if job["action"] == "delete":
            if not app and not dep and not svc and not pods:
                return state, True
            return state, "rollout" if not app or app["metadata"].get("deletionTimestamp") else "compare"
        if job["action"] == "register" and row and not row["managed"]:
            return state, "Registration ownership changed."
        if not row:
            return state, "compare"
        op = app.get("status", {}).get("operationState") or {}
        rev = (op.get("syncResult") or {}).get("revision") or (
            (op.get("operation") or {}).get("sync") or {}
        ).get("revision")
        if (
            rev
            and rev == job["revision"]
            and row["operation"] in ("Error", "Failed")
            and not app.get("operation")
            and job["action"] != "retry"
        ):
            return state, "Argo CD sync failed. Review deployment events."
        if "Argo CD" in state or row["sync"] != "Synced" or not dep or not matches(dep, target):
            return state, "compare"
        if row["operation"] in ("Failed", "Error"):
            return state, "compare"
        status = dep.status
        n = dep.spec.replicas
        if not status.observed_generation or status.observed_generation < dep.metadata.generation:
            return state, "rollout"
        if any(
            c.reason == "ProgressDeadlineExceeded" and c.status == "False" for c in status.conditions or []
        ):
            return state, "Deployment exceeded its progress deadline."
        if app.get("operation") or row["operation"] in ("Running", "Terminating"):
            return state, "rollout"
        if (
            row["health"] == "Healthy"
            and svc
            and not svc.metadata.deletion_timestamp
            and not dep.metadata.deletion_timestamp
            and not app["metadata"].get("deletionTimestamp")
            and n
            == status.updated_replicas
            == status.available_replicas
            == status.ready_replicas
            == status.replicas
            == ready
            == len(pods)
        ):
            return state, True
        return state, "rollout"


async def tick(store, settings, first_sync=None):
    async with store.pool.connection() as conn:
        rows = await conn.execute(
            """SELECT *,started_at<now()-interval '15 minutes' AS expired
          FROM service_operations WHERE issuer=%s AND failure IS NULL AND phase!='done'
          AND (phase!='commit' OR (started_at<now()-interval '2 minutes'
              AND checked_at<now()-interval '30 seconds'))
          AND checked_at<now()-interval '3 seconds'
          ORDER BY checked_at LIMIT 1 FOR UPDATE SKIP LOCKED""",
            (store.issuer,),
        )
        job = await rows.fetchone()
        if not job:
            return
        oid, phase = job["id"], job["phase"]
        if job["expired"]:
            await record(
                conn,
                oid,
                phase,
                {
                    "commit": "GitOps commit unconfirmed. Inspect main before retrying.",
                    "compare": "Argo CD comparison timed out. Check sync and target resources.",
                }.get(phase, "Kubernetes verification timed out. Check rollout and pod events."),
                failed=True,
            )
            return
        await conn.execute("UPDATE service_operations SET checked_at=clock_timestamp() WHERE id=%s", (oid,))
        if phase == "commit":
            try:
                revision = await gitops.confirmed_revision(settings, oid)
            except Exception as exc:
                logger.warning("GitOps confirmation deferred (%s)", type(exc).__name__)
                return
            if revision:
                # Lost runtime metadata and production side effects require operator review.
                if job["action"] == "configure" or job["target"].get("first"):
                    await record(
                        conn,
                        oid,
                        phase,
                        "GitOps commit found. Review service settings and sync in Argo CD.",
                        revision,
                        failed=True,
                    )
                else:
                    await record(
                        conn, oid, "compare", "GitOps commit recovered. Checking Argo CD.", revision
                    )
            return
        try:
            if job["action"] == "promote" and job["target"].get("first"):
                await first_sync(conn, settings, job)
                return
            resources, result = await asyncio.to_thread(observe, settings, job)
            if result is True and phase == "confirm" and job["target"].get("retired_keys"):
                await asyncio.to_thread(
                    service_runtime.retire,
                    settings,
                    job["project"] + "-" + job["environment"],
                    job["service"],
                    job["target"]["retired_keys"],
                )
        except HTTPException as exc:
            await record(conn, oid, phase, str(exc.detail), failed=True)
            return
        except httpx.HTTPError:
            await record(
                conn,
                oid,
                phase,
                "Could not confirm production sync. Review Argo CD and Deploy.",
                failed=True,
            )
            return
        except client.ApiException as exc:
            if exc.status in (401, 403):
                await record(
                    conn, oid, phase, "Cluster access denied. Check portal-reader permissions.", failed=True
                )
                return
            logger.warning("Service check deferred (Kubernetes HTTP %s)", exc.status)
            return
        except Exception as exc:
            logger.warning("Service check deferred (%s)", type(exc).__name__)
            return
        if (
            result == "compare"
            and resources.get("Argo CD")
            and resources["Argo CD"] != job["resources"].get("Argo CD")
        ):
            await record(
                conn, oid, phase, f"Argo CD reported {resources['Argo CD']}. Waiting for recovery."
            )
        if resources != job["resources"]:
            await conn.execute(
                "UPDATE service_operations SET resources=%s WHERE id=%s", (Jsonb(resources), oid)
            )
        if result == "compare":
            if phase != "compare":
                await record(conn, oid, "compare", "Rechecking Argo CD and target resources")
            return
        if result is not True and result != "rollout":
            await record(conn, oid, phase, result, failed=True)
            return
        manual = job["action"] == "register" and job["environment"] == "prod"
        deleting = job["action"] == "delete"
        if phase == "compare" and not manual:
            await record(
                conn, oid, "rollout", "Checking resource removal" if deleting else "Checking the rollout"
            )
        if result is True:
            if not manual and phase != "confirm":
                await record(conn, oid, "confirm", "Rechecking cluster state before completion")
                return
            message = "Cleanup verified" if deleting else "Deployment and ready pods verified"
            if manual:
                message = "Registration verified. Open Deploy to start the first production rollout."
            await record(conn, oid, "done", message)
