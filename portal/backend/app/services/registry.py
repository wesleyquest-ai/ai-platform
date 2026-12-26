"""Distribute one optional, pull-only registry credential to catalogued environments."""

import asyncio
import base64
import json
import logging
import re
from pathlib import Path

from ..integrations.kubernetes import _TIMEOUT, _core_api
from ..integrations.registry import REPOSITORY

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


def reconcile(api, ns, scope, data):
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
    if not scope:
        if notes.get(MODE) != "auto":
            return
        data = EMPTY
    if secret.data == data and notes.get(SCOPE) == scope and notes.get(MODE) == "auto":
        return
    annotations = {**notes, MODE: "auto"}
    if scope:
        annotations[SCOPE] = scope
    else:
        annotations.pop(SCOPE, None)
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


def sync(ctx):
    config = read_config()
    if config is None:
        return
    scopes, data = config
    with _core_api(ctx.settings.kubernetes_mode, ctx.settings.kubeconfig) as api:
        for project, definition in ctx.definitions().items():
            rule = scopes.get(project, scopes.get("*"))
            scope = rule.replace("{project}", project) if rule else None
            for env in ("dev", "prod") if definition.production else ("dev",):
                ns = f"{project}-{env}"
                try:
                    reconcile(api, ns, scope, data)
                except Exception as exc:
                    logger.warning("Service registry sync deferred for %s (%s)", ns, type(exc).__name__)


async def worker(ctx):
    while True:
        try:
            await asyncio.to_thread(sync, ctx)
        except Exception as exc:
            logger.warning("Service registry configuration unavailable (%s)", type(exc).__name__)
        await asyncio.sleep(30)
