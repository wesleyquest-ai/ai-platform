"""Distribute pull-only registry credentials to catalogued environments."""

import asyncio
import base64
import json
import logging
import re
from pathlib import Path

from ..integrations.kubernetes import _TIMEOUT, _core_api
from ..integrations.registry import PROFILE, REPOSITORY, TOKEN_URL

CONFIG = Path("/etc/portal/service-registry/config.json")
MODE = "platform.ai-platform.io/registry-mode"
SCOPE = "platform.ai-platform.io/repository"
KEY = ".dockerconfigjson"
EMPTY = {KEY: "e30="}
logger = logging.getLogger(__name__)


def read_config():
    try:
        config = json.loads(CONFIG.read_bytes())
    except FileNotFoundError:
        return None
    scopes = config["scopes"]
    if not isinstance(scopes, dict):
        raise ValueError
    auth = config["auth"]
    hosts = set()
    for key, scope in scopes.items():
        if key != "*" and not re.fullmatch(r"project-[a-z0-9-]+", key):
            raise ValueError
        if scope is None:
            continue
        repo = scope.removesuffix("/").replace("{project}", "project-example")
        if not re.fullmatch(REPOSITORY, repo) or "{" in scope.split("/")[0]:
            raise ValueError
        hosts.add(repo.split("/")[0])
    if len(hosts) > 1:
        raise ValueError
    if not hosts:
        return scopes, EMPTY
    user, _, token = base64.b64decode(auth, validate=True).partition(b":")
    if not user or not token:
        raise ValueError
    payload = json.dumps({"auths": {hosts.pop(): {"auth": auth}}}).encode()
    return scopes, {KEY: base64.b64encode(payload).decode()}


def reconcile(api, ns, scope, data, profile="", token_url="", *, legacy=True):
    secret = api.read_namespaced_secret("service-pull", ns, _request_timeout=_TIMEOUT)
    meta = secret.metadata
    notes = meta.annotations or {}
    if (
        meta.deletion_timestamp
        or secret.type != "kubernetes.io/dockerconfigjson"
        or (meta.labels or {}).get("app.kubernetes.io/name") != "portal-service-registry"
    ):
        return
    # Only claim empty GitOps placeholders. Existing credentials need explicit opt-in.
    if notes.get(MODE) != "auto" and (MODE in notes or SCOPE in notes or secret.data != EMPTY):
        return
    if not profile and not legacy and not notes.get(PROFILE):
        return
    if not scope:
        if notes.get(MODE) != "auto":
            return
        data = EMPTY
    annotations = {**notes, MODE: "auto"}
    if scope:
        annotations[SCOPE] = scope
    else:
        annotations.pop(SCOPE, None)
    for key, value in [(PROFILE, profile), (TOKEN_URL, token_url)]:
        if value:
            annotations[key] = value
        else:
            annotations.pop(key, None)
    if secret.data == data and notes == annotations:
        return
    api.patch_namespaced_secret(
        "service-pull",
        ns,
        [
            {"op": "test", "path": "/metadata/resourceVersion", "value": meta.resource_version},
            {"op": "add", "path": "/metadata/annotations", "value": annotations},
            {"op": "add", "path": "/data", "value": data},
        ],
        _request_timeout=_TIMEOUT,
    )


SOURCE = "portal-registry-credentials"
NAMESPACE = Path("/var/run/secrets/kubernetes.io/serviceaccount/namespace")


def source(api, ref=None, value=None):
    ns = NAMESPACE.read_text().strip()
    secret = api.read_namespaced_secret(SOURCE, ns, _request_timeout=_TIMEOUT)
    data = secret.data or {}
    if ref is None:
        return data
    if value is None:
        data.pop(ref, None)
    else:
        data[ref] = value
    api.patch_namespaced_secret(
        SOURCE,
        ns,
        [
            {"op": "test", "path": "/metadata/resourceVersion", "value": secret.metadata.resource_version},
            {"op": "add", "path": "/data", "value": data},
        ],
        _request_timeout=_TIMEOUT,
    )


async def load(store):
    async with store.pool.connection() as conn:
        row = await (
            await conn.execute(
                "SELECT revision,config FROM portal_registries WHERE issuer=%s", (store.issuer,)
            )
        ).fetchone()
    if row:
        return row["revision"], row["config"]
    return 0, {"profiles": {}, "projects": {}, "default": ""}


def selection(config, scopes, project, env):
    rule = config["projects"].get(project, {})
    name = rule.get(env) or rule.get("dev") or ("" if project in scopes else config["default"])
    if name:
        profile = config["profiles"][name]
        path = rule.get("path") or profile["path"]
        return name, profile["host"] + "/" + path.replace("{project}", project)
    path = scopes.get(project, scopes.get("*"))
    return "", path.replace("{project}", project) if path else None


def live(ctx, project, production):
    result = {}
    with _core_api(ctx.settings.kubernetes_mode, ctx.settings.kubeconfig) as api:
        for env in ("dev", "prod") if production else ("dev",):
            try:
                secret = api.read_namespaced_secret(
                    "service-pull", f"{project}-{env}", _request_timeout=_TIMEOUT
                )
                notes = secret.metadata.annotations or {}
                mode = notes.get(MODE) or ("Empty" if secret.data == EMPTY else "Unmanaged")
                result[env] = {
                    "mode": mode,
                    "scope": notes.get(SCOPE, ""),
                    "profile": notes.get(PROFILE, "") if mode == "auto" else "",
                }
            except Exception:
                result[env] = {"mode": "Unavailable", "scope": "", "profile": ""}
    return result


def sync(ctx, config=None):
    legacy = read_config()
    config = config or {"profiles": {}, "projects": {}, "default": ""}
    if legacy is None and not config["profiles"] and not config.get("managed"):
        return
    scopes, data = legacy or ({}, EMPTY)
    with _core_api(ctx.settings.kubernetes_mode, ctx.settings.kubeconfig) as api:
        credentials = None
        for project, definition in ctx.definitions().items():
            for env in ("dev", "prod") if definition.production else ("dev",):
                ns = f"{project}-{env}"
                try:
                    name, scope = selection(config, scopes, project, env)
                    if name:
                        if credentials is None:
                            credentials = source(api)
                        profile = config["profiles"][name]
                        auth = credentials[profile["ref"]]
                        payload = json.dumps({"auths": {profile["host"]: {"auth": auth}}}).encode()
                        reconcile(
                            api,
                            ns,
                            scope,
                            {KEY: base64.b64encode(payload).decode()},
                            name,
                            profile["realm"],
                        )
                    else:
                        reconcile(api, ns, scope, data, legacy=legacy is not None)
                except Exception as exc:
                    logger.warning("Service registry sync deferred for %s (%s)", ns, type(exc).__name__)


async def worker(ctx):
    while True:
        try:
            revision, config = await load(ctx.auth.memberships)
            await asyncio.to_thread(sync, ctx, {**config, "managed": bool(revision)})
        except Exception as exc:
            logger.warning("Service registry configuration unavailable (%s)", type(exc).__name__)
        await asyncio.sleep(30)
