"""Environment-scoped changes. Never delete Airflow history or execute DAG source."""

import asyncio
import hashlib
import json
from typing import Literal

import yaml
from fastapi import HTTPException, Request
from pydantic import BaseModel, ConfigDict

from ..catalog import ProjectId
from ..integrations import airflow, gitops
from ..services import pipeline_monitor
from . import pipeline_releases as release
from . import releases
from .pipeline_releases import require

DEV = release.ROOT + "dev/"
BLOCK = DEV + "retired.json"
KUSTOMIZE = DEV + "kustomization.yaml"
ACCOUNTS = DEV + "accounts.json"
ACCESS = DEV + "pipeline-access.yaml"
PORTAL = release.PORTAL.replace("-prod.yaml", ".yaml")
Action = Literal["pause", "resume", "delete"]
Environment = Literal["dev", "prod"]


class Approval(BaseModel):
    model_config = ConfigDict(extra="forbid")
    uid: str
    target: str
    head: str
    confirmation: str


def paths(env, dag):
    if env == "prod":
        return [release.LIVE, release.PREVIOUS, release.PORTAL]
    return [release.DEV, DEV + dag + ".py", KUSTOMIZE, ACCOUNTS, ACCESS, PORTAL, BLOCK, release.PUBLISHERS]


def dump(value):
    return json.dumps(value, sort_keys=True, indent=2) + "\n"


def remove(files, project, env, uid, dag):
    filename = dag + ".py"
    name = dag.removeprefix(project + "-")
    prod = env == "prod"
    if prod:
        bundle, params, users = yaml.safe_load_all(files[release.LIVE])
        data = bundle["data"]
        catalog = json.loads(data["catalog.json"])
        accounts = json.loads(users["data"]["accounts.json"])
        code = data.pop(filename, None)
    else:
        catalog = json.loads(files[release.DEV])
        accounts = json.loads(files[ACCOUNTS])
        params, hook = yaml.safe_load_all(files[ACCESS])
        code = files[DEV + filename]
        publisher = json.loads(files[release.PUBLISHERS]).get(project + "/airflow-dags", {})
        require(publisher.get("uid") == uid, "Development publisher changed.")
    entries = catalog.get(project, {})
    account = accounts.get(project, {})
    require(
        account.get("uid") == uid == params["data"].get(project + ".uid")
        and account["dags"] == sorted(project + "-" + n for n in entries),
        "Catalog or namespace changed.",
    )
    entry = entries.pop(name, None)
    require(
        code and entry and entry.get("source") == "airflow-dags" and entry.get("revision"),
        "Only published project pipelines can be removed.",
    )
    account["dags"].remove(dag)
    images = {
        item["image"] for e in entries.values() for item in (e["images"].values() if "images" in e else [e])
    }
    params["data"][project + ".images"] = "|" + "|".join(sorted(images)) + "|"
    path = release.PORTAL if prod else PORTAL
    portal = yaml.safe_load(files[path])
    key = project + (".prod.json" if prod else ".json")
    before = json.loads(portal["data"][key])
    require(before == {"uid": uid, "dags": sorted([*account["dags"], dag])}, "Portal catalog changed.")
    portal["data"][key] = json.dumps(account, sort_keys=not prod)
    updates = {path: yaml.safe_dump(portal, sort_keys=False)}
    if prod:
        previous = json.loads(files[release.PREVIOUS])
        previous.pop(dag, None)
        data["catalog.json"] = json.dumps(catalog, sort_keys=True)
        users["data"]["accounts.json"] = json.dumps(accounts, sort_keys=True)
        updates[release.LIVE] = yaml.safe_dump_all([bundle, params, users], sort_keys=False)
        updates[release.PREVIOUS] = dump(previous)
    else:
        line = "      - " + filename + "\n"
        require(files[KUSTOMIZE].count(line) == 1, "Check the development bundle.")
        retired = json.loads(files[BLOCK])
        retired.setdefault(project, {})[name] = uid
        updates.update(
            {
                DEV + filename: None,
                KUSTOMIZE: files[KUSTOMIZE].replace(line, ""),
                release.DEV: dump(catalog),
                ACCOUNTS: dump(accounts),
                BLOCK: dump(retired),
                ACCESS: yaml.safe_dump_all([params, hook], sort_keys=False),
            }
        )
    return release.stamp(code, entry), entry["revision"], updates


def inspect(cfg, dag, action, expected=None, apply=False):
    with airflow.session(cfg, dag) as client:
        info = client.request()
        require(
            not info.get("is_stale") and not info.get("has_import_errors"),
            "Check DAG sync and imports first.",
        )
        stamp = info.get("description") or ""
        if action != "delete":
            stamp = hashlib.sha256((dag + "|" + action + "|" + stamp).encode()).hexdigest()
        require(expected is None or stamp == expected, "Pipeline version changed. Review again.")
        if action == "delete":
            require(info["is_paused"], "Pause this pipeline before removing it.")
            for state in ("queued", "running"):
                require(
                    not client.request("/dagRuns", params={"state": state, "limit": 1})["dag_runs"],
                    "Wait for active runs to finish.",
                )
        else:
            paused = action == "pause"
            require(info["is_paused"] is not paused, "Schedule already changed. Refresh runs.")
            if apply:
                result = client.request(
                    params={"update_mask": "is_paused"}, body={"is_paused": paused}, patch=True
                )
                require(result["is_paused"] is paused, "Schedule change not confirmed.")
        return stamp


def register(api, ctx, access):
    Viewer = ctx.viewer
    path = "/projects/{project}/pipeline-controls/{env}/{dag}/{action}"

    async def transaction(project, env, dag, action, user, body=None):
        cfg, _ = await asyncio.to_thread(access, user, project, True, env)
        if not cfg or dag not in cfg["dags"]:
            raise HTTPException(404, "Pipeline not found.")
        db = ctx.auth.memberships
        if not db:
            raise HTTPException(503, "Activity storage unavailable.")
        review = dict(uid=cfg["uid"], head="", target="", revision="")

        def validate():
            require(
                body.confirmation == dag
                and all(review[k] == getattr(body, k) for k in ("uid", "head", "target")),
                "Review the current pipeline and confirm its exact name.",
            )

        if action != "delete":
            review["target"] = await asyncio.to_thread(inspect, cfg, dag, action)
            if not body:
                return review
            validate()
            oid = await pipeline_monitor.reserve(db, user, project, dag, action, review, env)
            try:
                await asyncio.to_thread(inspect, cfg, dag, action, review["target"], True)
            except Exception:
                await pipeline_monitor.record(
                    db, oid, "unconfirmed", failure="Check Airflow before retrying."
                )
                raise
            await pipeline_monitor.record(db, oid, "verified")
            return {"operation": oid}
        releases.authorize(ctx, user, project, env)
        s = ctx.settings
        async with (
            releases.upstream(),
            gitops.writer(
                s.gitops_repository,
                s.gitops_write_token,
                s.gitops_web_url if s.gitops_provider == "gitlab" else None,
            ) as writer,
        ):
            head, files = await writer.read(paths(env, dag))
            require(
                all(files.get(p) for p in paths(env, dag)), "Check GitOps catalogs and removal support."
            )
            target, revision, updates = remove(files, project, env, cfg["uid"], dag)
            review.update(head=head, target=target, revision=revision)
            if not body:
                await asyncio.to_thread(inspect, cfg, dag, action, target)
                return review
            validate()
            oid = await pipeline_monitor.reserve(db, user, project, dag, action, review, env)
            try:
                await asyncio.to_thread(inspect, cfg, dag, action, target)
            except Exception:
                await pipeline_monitor.record(db, oid, "failed", failure="Removal preconditions changed.")
                raise
            try:
                result = await writer.write(
                    head,
                    updates,
                    f"remove {dag} from {env}",
                    f"Portal actor: {user.id}\nSource: {revision}",
                )
            except Exception:
                await pipeline_monitor.record(
                    db, oid, "unconfirmed", failure="Check GitOps before retrying."
                )
                raise
            await pipeline_monitor.record(db, oid, "syncing", commit=result["commit"])
            return {**result, "operation": oid}

    @api.get(path)
    async def review_control(project: ProjectId, env: Environment, dag: str, action: Action, user: Viewer):
        return await transaction(project, env, dag, action, user)

    @api.post(path)
    async def apply_control(
        project: ProjectId,
        env: Environment,
        dag: str,
        action: Action,
        user: Viewer,
        body: Approval,
        request: Request,
    ):
        if not ctx.auth.origin or request.headers.get("origin") != ctx.auth.origin:
            raise HTTPException(403, "Invalid request origin.")
        return await transaction(project, env, dag, action, user, body)
