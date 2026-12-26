"""Read-only service releases. Never forward raw Application specs or operation logs."""

import re

from kubernetes import client

from .. import catalog
from .kubernetes import _TIMEOUT, _core_api, _pages

PREFIX = "platform.ai-platform.io/"


def applications(api):
    argo = client.CustomObjectsApi(api.api_client)
    token = None
    while True:
        page = argo.list_namespaced_custom_object(
            "argoproj.io",
            "v1alpha1",
            "argocd",
            "applications",
            label_selector=PREFIX + "project",
            limit=250,
            _continue=token,
            _request_timeout=_TIMEOUT,
        )
        yield from page["items"]
        token = page["metadata"].get("continue")
        if not token:
            break


def service(app, allowed, repository):
    meta = app["metadata"]
    labels = meta.get("labels") or {}
    key = labels.get(PREFIX + "project")
    name = labels.get("app.kubernetes.io/name", "")
    env = labels.get(PREFIX + "environment")
    if key not in allowed or env not in ("dev", "prod"):
        return None
    if not re.fullmatch(r"[a-z](?:[a-z0-9-]*[a-z0-9])?", name):
        return None
    ns = f"{key}-{env}"
    overlay = "production" if env == "prod" else "development"
    spec = app["spec"]
    source = spec.get("source") or {}
    if (
        meta["name"] != f"{key}-{name}-{env}"
        or spec.get("project") != ns + "-apps"
        or spec.get("destination") != {"server": "https://kubernetes.default.svc", "namespace": ns}
        or spec.get("sources")
        or source.get("path") != f"apps/{key}/{name}/overlays/{overlay}"
        or (
            repository and source.get("repoURL", "").removesuffix(".git") != repository.removesuffix(".git")
        )
    ):
        return None
    status = app.get("status") or {}
    sync = status.get("sync") or {}
    operation = status.get("operationState") or {}
    return {
        "project": key,
        "environment": env,
        "service": name,
        "namespace": ns,
        "application": meta["name"],
        "sync": sync.get("status", "Unknown"),
        "health": (status.get("health") or {}).get("status", "Unknown"),
        "operation": operation.get("phase"),
        "revision": sync.get("revision"),
        "conditions": [c.get("type") for c in status.get("conditions") or []],
        "history": [
            {"revision": h.get("revision"), "deployed": h.get("deployedAt")}
            for h in reversed((status.get("history") or [])[-10:])
        ],
        "images": (status.get("summary") or {}).get("images") or [],
        "ready": None,
        "desired": None,
    }


def read(settings, allowed):
    if not allowed:
        return []
    production = (
        {k for k, v in catalog.read(settings.projects_file).items() if v.production and k in allowed}
        if getattr(settings, "projects_file", None)
        else set()
    )
    with _core_api(settings.kubernetes_mode, settings.kubeconfig) as api:
        rows = [
            row
            for app in applications(api)
            if (row := service(app, allowed, settings.gitops_web_url))
            and (row["environment"] == "dev" or row["project"] in production)
        ]
        apps = client.AppsV1Api(api.api_client)
        index = {(row["namespace"], row["service"]): row for row in rows}
        for ns in sorted({row["namespace"] for row in rows}):
            for deployment in _pages(apps.list_namespaced_deployment, ns):
                row = index.get((ns, deployment.metadata.name))
                if (
                    row
                    and (deployment.metadata.labels or {}).get("app.kubernetes.io/name") == row["service"]
                ):
                    row["ready"] = deployment.status.ready_replicas or 0
                    row["desired"] = deployment.spec.replicas
                    containers = deployment.spec.template.spec.containers
                    images = list(dict.fromkeys(c.image for c in containers if c.image))
                    if images:
                        row["images"] = images
        return sorted(rows, key=lambda row: row["application"])
