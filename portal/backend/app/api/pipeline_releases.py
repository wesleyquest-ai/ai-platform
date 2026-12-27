"""Promote one trusted DAG from the GitOps snapshot. Never execute DAG code in Portal."""

import ast
import asyncio
import hashlib
import json
import re
from typing import Literal

import yaml
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from ..catalog import ProjectId
from ..integrations import airflow, gitops
from ..services import pipeline_monitor
from . import releases

ROOT = "platform/dataops/airflow/"
DEV = ROOT + "dev/catalog.json"
PUBLISHERS = ROOT + "publishers.json"
LIVE = ROOT + "prod/releases.yaml"
PREVIOUS = ROOT + "prod/previous.json"
PORTAL = "apps/portal/overlays/development/pipeline-catalog-prod.yaml"


class Approval(BaseModel):
    model_config = ConfigDict(extra="forbid")
    head: str = Field(pattern=r"^[a-f0-9]{40}$")
    uid: str
    target: str = Field(pattern=r"^[a-f0-9]{64}$")


def require(ok, message):
    if not ok:
        raise HTTPException(409, message)


def stamp(code, entry):
    return hashlib.sha256(code.encode() + json.dumps(entry, sort_keys=True).encode()).hexdigest()


def config(name, data):
    return {"apiVersion": "v1", "kind": "ConfigMap", "metadata": {"name": name}, "data": data}


def verify_runtime(dev, prod, dag, target, previous):
    if previous:
        with airflow.session(prod[0], dag) as client:
            require(
                client.request()["description"] == previous,
                "Wait for production to load the current release.",
            )
            for state in ("queued", "running"):
                require(
                    not client.request("/dagRuns", params={"state": state, "limit": 1})["dag_runs"],
                    "Production run in progress.",
                )
    if dev:
        cfg, created = dev
        with airflow.session(cfg, dag) as client:
            info = client.request("/details")
            version = (info.get("latest_dag_version") or {}).get("id")
            require(
                version
                and info.get("description") == target
                and not info.get("is_stale")
                and not info.get("has_import_errors"),
                "Wait for Airflow to parse this development revision.",
            )
            rows = client.request(
                "/dagRuns",
                params={"order_by": "-run_after", "limit": 1, "run_after_gte": created.isoformat()},
            )["dag_runs"]
            require(
                rows
                and rows[0]["state"] == "success"
                and airflow.current(rows[0], created)
                and [v["id"] for v in rows[0]["dag_versions"]] == [version],
                "Run this revision successfully in Development first.",
            )


def plan(files, project, dag, uid, dev_uid):
    name = dag.removeprefix(project + "-")
    bundle, params, accounts_doc = yaml.safe_load_all(files[LIVE])
    for obj, key in zip(
        [bundle, params, accounts_doc],
        ["airflow-dags", "pipeline-images", "pipeline-accounts"],
        strict=True,
    ):
        require(obj == config(key, obj["data"]), "Unexpected production manifest.")
    data = bundle["data"]
    catalog = json.loads(data["catalog.json"])
    accounts = json.loads(accounts_doc["data"]["accounts.json"])
    previous = json.loads(files[PREVIOUS])
    entries = catalog.setdefault(project, {})
    current = entries.get(name)
    filename = dag + ".py"
    require((filename in data) == bool(current), "DAG ID collision.")
    require(accounts.get(project, {"uid": uid})["uid"] == uid, "Production namespace changed.")
    if dev_uid:
        entry = json.loads(files[DEV]).get(project, {}).get(name)
        code = files.get(ROOT + "dev/" + filename)
        require(
            code and entry and entry.get("source") == "airflow-dags",
            "Only published airflow-dags pipelines can be promoted.",
        )
    else:
        old = previous.get(dag)
        require(
            current and old and old["uid"] == uid and old["project"] == project,
            "No previous production release.",
        )
        code, entry = old["code"], old["entry"]
    publisher = json.loads(files[PUBLISHERS]).get(project + "/airflow-dags")
    require(
        publisher and (not dev_uid or publisher["uid"] == dev_uid),
        "Check the trusted publisher and project identity.",
    )
    require(
        re.fullmatch(releases.SHA, entry["revision"]) and entry["images"],
        "Missing published revision or images.",
    )
    for alias, item in entry["images"].items():
        image, sep, digest = item["image"].partition("@")
        policy = publisher["images"].get(alias)
        require(
            policy
            and image == policy["repository"]
            and item["private"] == policy["private"]
            and sep
            and re.fullmatch(releases.DIGEST, digest),
            "Review approved image repositories and digests.",
        )
    tree = ast.parse(code)
    require(
        not any(
            isinstance(node, ast.keyword)
            and node.arg == "storage"
            and not (isinstance(node.value, ast.Constant) and node.value.value is False)
            for node in ast.walk(tree)
        ),
        "Development storage cannot be promoted.",
    )
    target = stamp(code, entry)
    before = None
    if current:
        before = stamp(data[filename], current)
        require(target != before, "Production already uses this revision.")
        previous[dag] = {"project": project, "uid": uid, "code": data[filename], "entry": current}
    else:
        previous.pop(dag, None)
    entries[name] = entry
    data[filename] = code
    data["catalog.json"] = json.dumps(catalog, sort_keys=True)
    images = sorted({i["image"] for e in entries.values() for i in e["images"].values()})
    params["data"][project + ".uid"] = uid
    params["data"][project + ".images"] = "|" + "|".join(images) + "|"
    accounts[project] = {"uid": uid, "dags": sorted(project + "-" + n for n in entries)}
    accounts_doc["data"]["accounts.json"] = json.dumps(accounts, sort_keys=True)
    portal = config("pipeline-catalog-prod", {p + ".prod.json": json.dumps(a) for p, a in accounts.items()})
    updates = {
        LIVE: yaml.safe_dump_all([bundle, params, accounts_doc], sort_keys=False),
        PREVIOUS: json.dumps(previous, sort_keys=True, indent=2) + "\n",
        PORTAL: yaml.safe_dump(portal, sort_keys=False),
    }
    require(
        all(len(v.encode()) < 900000 for v in updates.values()), "Production catalog size limit reached."
    )
    return (
        {
            "uid": uid,
            "target": target,
            "revision": entry["revision"],
            "current": current and current["revision"],
            "images": [i["image"] for i in entry["images"].values()],
            "previous_images": [i["image"] for i in current["images"].values()] if current else [],
        },
        updates,
        before,
    )


def release_router(ctx):
    api = APIRouter()
    Viewer = ctx.viewer
    path = "/projects/{project}/pipeline-releases/{dag}/{action}"
    Action = Literal["promote", "rollback"]

    async def transaction(project, dag, action, user, approval=None):
        releases.authorize(ctx, user, project, "prod")
        require(
            re.fullmatch(re.escape(project) + r"-[a-z][a-z0-9-]{0,49}", dag), "Invalid project pipeline."
        )
        s = ctx.settings
        prod = await asyncio.to_thread(airflow.connection, s, project, "prod")
        require(prod[0], "Ask an administrator to enable Production in project Settings → Connections.")
        dev = None
        paths = [LIVE, PREVIOUS, PORTAL, PUBLISHERS]
        if action == "promote":
            dev = await asyncio.to_thread(airflow.connection, s, project)
            require(dev[0] and dag in dev[0]["dags"], "Development pipeline unavailable.")
            paths.extend([DEV, ROOT + "dev/" + dag + ".py"])
        async with (
            releases.upstream(),
            gitops.writer(
                s.gitops_repository,
                s.gitops_write_token,
                s.gitops_web_url if s.gitops_provider == "gitlab" else None,
            ) as writer,
        ):
            head, files = await writer.read(paths)
            require(
                all(files.get(p) for p in paths),
                "Check the published DAG and production configuration on main.",
            )
            review, updates, before = plan(files, project, dag, prod[0]["uid"], dev and dev[0]["uid"])
            review["head"] = head
            if approval:
                require(
                    all(review[k] == v for k, v in approval.model_dump().items()),
                    "Release changed. Review again.",
                )
            await asyncio.to_thread(verify_runtime, dev, prod, dag, review["target"], before)
            if not approval:
                return review
            db = ctx.auth.memberships
            oid = await pipeline_monitor.reserve(db, user, project, dag, action, review)
            try:
                result = await writer.write(
                    head,
                    updates,
                    f"{action} {dag} to production",
                    f"Portal actor: {user.id}\nSource: {review['revision']}",
                )
            except Exception:
                await pipeline_monitor.record(
                    db, oid, "unconfirmed", failure="Submission uncertain. Check GitOps before retrying."
                )
                raise
            await pipeline_monitor.record(db, oid, "syncing", commit=result["commit"])
            return {**result, "operation": oid}

    @api.get("/projects/{project}/pipeline-releases/{dag}")
    async def history(project: ProjectId, dag: str, user: Viewer):
        releases.authorize(ctx, user, project, "prod")
        cfg, _ = await asyncio.to_thread(airflow.connection, ctx.settings, project, "prod")
        if not cfg:
            return {"items": []}
        db = ctx.auth.memberships
        async with db.pool.connection() as conn:
            rows = await conn.execute(
                """SELECT id,action,revision,git_commit,phase,started_at,failure FROM pipeline_releases
              WHERE issuer=%s AND project=%s AND namespace_uid=%s AND dag=%s
              AND action IN ('promote','rollback')
              ORDER BY started_at DESC LIMIT 5""",
                (db.issuer, project, cfg["uid"], dag),
            )
            return {"items": await rows.fetchall()}

    @api.get(path)
    async def review(project: ProjectId, dag: str, action: Action, user: Viewer):
        return await transaction(project, dag, action, user)

    @api.post(path)
    async def submit(
        project: ProjectId, dag: str, action: Action, user: Viewer, request: Request, body: Approval
    ):
        if not ctx.auth.origin or request.headers.get("origin") != ctx.auth.origin:
            raise HTTPException(403, "Invalid request origin.")
        return await transaction(project, dag, action, user, body)

    return api
