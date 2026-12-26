"""Manual digest promotion of registered single-image Kustomize services."""

import asyncio
import re
import subprocess
from contextlib import asynccontextmanager
from typing import Literal

import httpx
import yaml
from fastapi import APIRouter, HTTPException, Request
from kubernetes.client.exceptions import ApiException
from kubernetes.config import ConfigException
from pydantic import BaseModel, ConfigDict, Field
from urllib3.exceptions import HTTPError

from ..catalog import ProjectId
from ..integrations import deployments, gitops
from .dependencies import Context

DIGEST = r"sha256:[a-f0-9]{64}"
SHA = r"[a-f0-9]{40}"
BUSY = "Another deployment is in progress. Refresh before trying again."


class Change(BaseModel):
    model_config = ConfigDict(extra="forbid")
    head: str = Field(pattern=f"^{SHA}$")
    uid: str = Field(min_length=1, max_length=128)
    current: str = Field(pattern=f"^{DIGEST}$")
    target: str = Field(pattern=f"^{DIGEST}$")
    action: Literal["deploy", "rollback", "retry"]
    confirmation: str = ""


def authorize(ctx, user, project, env):
    if not user or not user.can_read(project):
        raise HTTPException(403, "Project access required.")
    if env not in ("dev", "prod"):
        raise HTTPException(400, "Invalid environment.")
    if not user.admin and user.roles.get(project) not in (
        {"owner"} if env == "prod" else {"developer", "owner"}
    ):
        raise HTTPException(403, "Deployment permission required.")
    target = ctx.definitions().get(project)
    if not target or (env == "prod" and not target.production):
        raise HTTPException(404, "Environment not configured.")
    s = ctx.settings
    if not (ctx.auth.memberships and s.gitops_repository and s.gitops_write_token and s.projects_file):
        raise HTTPException(503, "Deployment writes are not configured.")


def snapshot(settings, project, env, name):
    appname = f"{project}-{name}-{env}"
    with deployments._core_api(settings.kubernetes_mode, settings.kubeconfig) as api:
        for app in deployments.applications(api):
            if app["metadata"]["name"] != appname:
                continue
            row = deployments.service(app, {project}, settings.gitops_web_url)
            spec = app["spec"]
            if (
                not row
                or row["service"] != name
                or row["environment"] != env
                or spec["source"].get("targetRevision") != "main"
                or spec["source"].get("kustomize")
                or spec["source"].get("plugin")
            ):
                break
            automated = (spec.get("syncPolicy") or {}).get("automated")
            auto = automated is not None and automated.get("enabled", True)
            if env == "prod" and auto:
                raise HTTPException(409, "Disable automatic production sync first.")
            if app["metadata"].get("deletionTimestamp"):
                raise HTTPException(409, "Application deletion in progress.")
            row["busy"] = bool(app.get("operation")) or row["operation"] in ("Running", "Terminating")
            return (
                appname,
                app["metadata"]["uid"],
                spec["source"]["path"] + "/kustomization.yaml",
                auto,
                row,
            )
    raise HTTPException(404, "No matching registered service.")


def overlay(text, namespace, name):
    try:
        doc = yaml.safe_load(text or "")
        (image,) = doc["images"]
        if (
            doc.get("kind") != "Kustomization"
            or doc.get("namespace") != namespace
            or image.get("name") != name
            or "newTag" in image
            or not re.fullmatch(r"[a-z0-9._:/-]+", image["newName"])
            or not re.fullmatch(DIGEST, image["digest"])
            or text.count(image["digest"]) != 1
        ):
            raise ValueError
        return image["newName"], image["digest"]
    except (yaml.YAMLError, KeyError, TypeError, ValueError, AttributeError) as exc:
        raise HTTPException(
            409, "A single pinned service image in the environment overlay is required."
        ) from exc


@asynccontextmanager
async def upstream():
    try:
        yield
    except HTTPException:
        raise
    except (
        ApiException,
        ConfigException,
        HTTPError,
        httpx.HTTPError,
        OSError,
        ValueError,
        KeyError,
        subprocess.SubprocessError,
    ) as exc:
        raise HTTPException(503, "GitOps unavailable. Check main before retrying.") from exc


async def sync(settings, app, scope, revision=None, *, expected_uid=None):
    url = settings.argocd_url
    if not (
        url
        and url.scheme == "https"
        and not url.username
        and not url.password
        and not url.query
        and not url.fragment
        and settings.argocd_token
    ):
        raise HTTPException(503, "Manual sync is not configured. Contact a platform administrator.")
    endpoint = str(url).rstrip("/") + "/api/v1/applications/" + app
    headers = {"Authorization": "Bearer " + settings.argocd_token.get_secret_value()}
    async with httpx.AsyncClient(
        headers=headers, verify=gitops.github_tls(), timeout=12, trust_env=False
    ) as client:
        if revision is None:
            result = await client.get(endpoint, params={"project": scope})
        else:
            result = await client.post(
                endpoint + "/sync", json={"revision": revision, "prune": False, "project": scope}
            )
        result.raise_for_status()
        if expected_uid and result.json()["metadata"]["uid"] != expected_uid:
            raise HTTPException(409, "Argo CD application changed. Refresh before deploying.")


async def release(ctx, user, project, env, name, change=None):
    authorize(ctx, user, project, env)
    s = ctx.settings
    auth = ctx.auth
    if not re.fullmatch(r"[a-z](?:[a-z0-9-]*[a-z0-9])?", name) or len(f"{project}-{name}-{env}") > 63:
        raise HTTPException(400, "Invalid service.")
    async with auth.memberships.pool.connection() as conn, upstream():
        if change:
            lock = await conn.execute(
                "SELECT pg_try_advisory_xact_lock(hashtextextended(%s,0)) AS held", (project,)
            )
            if not (await lock.fetchone())["held"]:
                raise HTTPException(409, BUSY)
            if not user.admin:
                role = await conn.execute(
                    "SELECT role FROM project_members WHERE issuer=%s AND subject=%s AND project=%s",
                    (auth.issuer, user.id, project),
                )
                if (await role.fetchone() or {}).get("role") != user.roles.get(project):
                    raise HTTPException(403, "Project membership changed.")
            deleting = await conn.execute(
                "SELECT 1 FROM project_deletions WHERE issuer=%s AND project=%s AND phase<>'done'",
                (auth.issuer, project),
            )
            if await deleting.fetchone():
                raise HTTPException(409, "Project deletion in progress.")
        app, uid, path, auto, row = await asyncio.to_thread(snapshot, s, project, env, name)
        if change and row["busy"]:
            raise HTTPException(409, BUSY)
        scope = f"{project}-{env}-apps"
        history = await conn.execute(
            """SELECT id,username,requested_at,previous_image,target_image,revision,action,submitted
          FROM portal_releases WHERE issuer=%s AND application_uid=%s ORDER BY id DESC LIMIT 20""",
            (auth.issuer, uid),
        )
        records = await history.fetchall()
        async with gitops.writer(
            s.gitops_repository,
            s.gitops_write_token,
            s.gitops_web_url if s.gitops_provider == "gitlab" else None,
        ) as writer:
            head, files = await writer.read([path])
            text = files[path]
            repo, current = overlay(text, f"{project}-{env}", name)
            current_image = repo + "@" + current
            last = records[0] if records else None
            retry = bool(
                not auto
                and last
                and last["target_image"] == current_image
                and head == last["revision"]
                and (not last["submitted"] or row["operation"] in ("Failed", "Error"))
                and row["sync"] != "Synced"
            )
            if not change:
                return dict(
                    head=head,
                    uid=uid,
                    repository=repo,
                    current=current,
                    history=records,
                    busy=row["busy"],
                    retry=retry and not row["busy"],
                    configured=auto or bool(s.argocd_url and s.argocd_token),
                )
            if change.head != head or change.uid != uid or change.current != current:
                raise gitops.conflict()
            if env == "prod" and change.confirmation != app:
                raise HTTPException(400, "Confirm the production application name.")
            target = repo + "@" + change.target
            if change.action == "retry":
                if not retry or target != current_image or head != last["revision"]:
                    raise HTTPException(409, "Inspect the recorded revision in Argo CD before syncing.")
                revision = head
                await sync(s, app, scope, expected_uid=uid)
            else:
                if target == current_image:
                    raise HTTPException(409, "This digest is already selected.")
                if row["revision"] != head:
                    raise HTTPException(
                        409, "Wait for Argo CD to compare the latest main revision and refresh."
                    )
                if row["sync"] != "Synced" or (
                    row["health"] == "Progressing" and change.action != "rollback"
                ):
                    raise HTTPException(
                        409, "Resolve pending changes first, or roll back a synced rollout."
                    )
                if change.action == "rollback" and target not in {r["previous_image"] for r in records}:
                    raise HTTPException(409, "Choose a previous image from this service history.")
                if not auto:
                    try:
                        await sync(s, app, scope, expected_uid=uid)
                    except httpx.HTTPError as exc:
                        raise HTTPException(
                            503, "Check Argo CD access. No image change submitted."
                        ) from exc
                receipt = await writer.write(
                    head,
                    {path: text.replace(current, change.target)},
                    f"{change.action} {app}",
                    f"Portal actor: {user.id}\nFrom: {current_image}\nTo: {target}",
                )
                revision = receipt["commit"]
                result = await conn.execute(
                    """INSERT INTO portal_releases
                    (issuer,application,application_uid,actor,username,previous_image,target_image,revision,action)
                    VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
                    (
                        auth.issuer,
                        app,
                        uid,
                        user.id,
                        user.name,
                        current_image,
                        target,
                        revision,
                        change.action,
                    ),
                )
                event_id = (await result.fetchone())["id"]
            submitted = auto
            if not auto:
                try:
                    await sync(s, app, scope, revision)
                    submitted = True
                except (httpx.HTTPError, OSError):
                    submitted = False
            if change.action == "retry":
                await conn.execute(
                    """INSERT INTO portal_releases
                    (issuer,application,application_uid,actor,username,previous_image,target_image,
                     revision,action,submitted)
                    VALUES (%s,%s,%s,%s,%s,%s,%s,%s,'retry',%s)""",
                    (
                        auth.issuer,
                        app,
                        uid,
                        user.id,
                        user.name,
                        last["previous_image"],
                        target,
                        revision,
                        submitted,
                    ),
                )
            elif submitted:
                await conn.execute("UPDATE portal_releases SET submitted=true WHERE id=%s", (event_id,))
            return {"revision": revision, "submitted": submitted}


def router(ctx: Context):
    api = APIRouter(prefix="/projects/{project}/releases/{env}/{name}")
    Viewer = ctx.viewer

    @api.get("")
    async def plan(project: ProjectId, env: Literal["dev", "prod"], name: str, user: Viewer):
        return await release(ctx, user, project, env, name)

    @api.post("")
    async def submit(
        project: ProjectId,
        env: Literal["dev", "prod"],
        name: str,
        user: Viewer,
        request: Request,
        change: Change,
    ):
        if not ctx.auth.origin or request.headers.get("origin") != ctx.auth.origin:
            raise HTTPException(403, "Invalid request origin.")
        return await release(ctx, user, project, env, name, change)

    return api
