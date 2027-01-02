"""Read-only service releases. Never forward raw Application specs or operation logs."""

import re

from fastapi import HTTPException
from kubernetes import client
from urllib3.exceptions import HTTPError

from .. import catalog
from . import workspaces
from .kubernetes import _TIMEOUT, _core_api, _pages, _pod, recent_events

PREFIX = "platform.ai-platform.io/"
ACCESS = PREFIX + "http-access"


def service_host(application):
    stem, _, env = application.rpartition("-")
    short = stem.removeprefix("project-")
    # A legacy hostname must never become an alias for another application.
    if env == "dev":
        return short + ".dev"
    if env != "prod" or re.fullmatch(r"project-.*-(dev|prod)", short):
        return application
    return short


def exposure(deployment):
    labels = deployment.spec.template.metadata.labels or {}
    return labels.get(ACCESS, "internal")


def applications(api, selector=PREFIX + "project"):
    argo = client.CustomObjectsApi(api.api_client)
    token = None
    while True:
        page = argo.list_namespaced_custom_object(
            "argoproj.io",
            "v1alpha1",
            "argocd",
            "applications",
            label_selector=selector,
            limit=250,
            _continue=token,
            _request_timeout=_TIMEOUT,
        )
        yield from page["items"]
        token = page["metadata"].get("continue")
        if not token:
            break


def platform_sync(settings):
    results = {}
    with _core_api(settings.kubernetes_mode, settings.kubeconfig) as api:
        for app in applications(api, selector="!" + PREFIX + "project"):
            namespace = app.get("spec", {}).get("destination", {}).get("namespace")
            if not namespace:
                continue
            status = app.get("status") or {}
            sync = status.get("sync") or {}
            operation = status.get("operationState") or {}
            hooks = (operation.get("syncResult") or {}).get("resources") or []
            verification = next(
                (
                    h.get("hookPhase")
                    for h in hooks
                    if h.get("kind") == "Job"
                    and h.get("name") == "portal-verify"
                    and h.get("hookType") == "PostSync"
                ),
                None,
            )
            results.setdefault(namespace, []).append(
                dict(
                    name=app["metadata"]["name"],
                    sync=sync.get("status") or "Unknown",
                    health=(status.get("health") or {}).get("status") or "Unknown",
                    # Argo CD uses revisions for multi-source applications (Helm + Git).
                    revision=sync.get("revision")
                    or next(
                        (
                            rev
                            for rev in sync.get("revisions") or []
                            if re.fullmatch("[a-f0-9]{40}", rev or "")
                        ),
                        None,
                    ),
                    checked=status.get("reconciledAt"),
                    started=(status.get("operationState") or {}).get("startedAt"),
                    deployed=max(
                        (h["deployedAt"] for h in status.get("history") or [] if h.get("deployedAt")),
                        default=None,
                    ),
                    operation=operation.get("phase"),
                    **({"verification": verification} if verification else {}),
                )
            )
    return results


def service(app, allowed, repository, *, summary=False):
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
    identity = {
        "project": key,
        "environment": env,
        "service": name,
        "namespace": ns,
        "application": meta["name"],
        "sync": sync.get("status", "Unknown"),
        "health": (status.get("health") or {}).get("status", "Unknown"),
        "operation": operation.get("phase"),
        "ready": None,
        "desired": None,
    }
    if summary:
        return identity
    return {
        **identity,
        "managed": (meta.get("annotations") or {}).get(PREFIX + "registered-by") == "portal",
        "source_repository": (meta.get("annotations") or {}).get(PREFIX + "source"),
        "started": operation.get("startedAt"),
        "finished": operation.get("finishedAt"),
        "resources": [
            {"kind": r["kind"], "name": name, "sync": r.get("status")}
            for r in status.get("resources") or []
            if r.get("kind") in ("Service", "Deployment")
            and r.get("namespace") == ns
            and r.get("name") == name
        ],
        "revision": sync.get("revision"),
        "conditions": [c.get("type") for c in status.get("conditions") or []],
        "history": [
            {"revision": h.get("revision"), "deployed": h.get("deployedAt")}
            for h in reversed((status.get("history") or [])[-10:])
        ],
        "images": (status.get("summary") or {}).get("images") or [],
    }


def controlled_by(obj, kind, uids):
    return any(
        ref.controller and ref.kind == kind and ref.uid in uids
        for ref in obj.metadata.owner_references or []
    )


def rollout_stage(deployment):
    """Ready replicas may still belong to the previous ReplicaSet."""
    status = deployment.status
    desired = deployment.spec.replicas
    if status.observed_generation != deployment.metadata.generation:
        return "observing"
    if any(
        (condition.type == "Progressing" and condition.status == "False")
        or (condition.type == "ReplicaFailure" and condition.status == "True")
        for condition in status.conditions or []
    ):
        return "stalled"
    if (status.updated_replicas or 0) != desired:
        return "updating"
    if (status.replicas or 0) != desired:
        return "replacing"
    if (status.ready_replicas or 0) != desired or (status.available_replicas or 0) != desired:
        return "starting"
    return "available" if desired else "scaled_down"


def pod_settings(containers):
    if len(containers) != 1:
        return None
    app = containers[0]
    requests = app.resources.requests if app.resources else {}
    ports = [p.container_port for p in app.ports or [] if p.name == "http"]
    return {
        "cpu": (requests or {}).get("cpu"),
        "memory": (requests or {}).get("memory"),
        "port": ports[0] if len(ports) == 1 else None,
    }


def rollout(api, apps, ns, deployment):
    parent = {deployment.metadata.uid}
    replicas = {
        rs.metadata.uid: rs.metadata.name
        for rs in _pages(apps.list_namespaced_replica_set, ns)
        if controlled_by(rs, "Deployment", parent)
    }
    pods = {
        pod.metadata.uid: _pod(pod)
        for pod in _pages(api.list_namespaced_pod, ns)
        if controlled_by(pod, "ReplicaSet", replicas)
    }
    return {
        "updated": deployment.status.updated_replicas or 0,
        "available": deployment.status.available_replicas or 0,
        "issues": [
            c.reason
            for c in deployment.status.conditions or []
            if c.reason
            and (
                (c.type in ("Available", "Progressing") and c.status == "False")
                or (c.type == "ReplicaFailure" and c.status == "True")
            )
        ],
        "replicas": sorted(replicas.values()),
        "pods": sorted(pods.values(), key=lambda p: p.name),
        "events": recent_events(api, ns, parent | replicas.keys() | pods.keys()),
    }


def internal_endpoint(service, deployment, row):
    spec = service.spec
    name = row["service"]
    labels = deployment.spec.template.metadata.labels or {}
    if (
        service.metadata.name != name
        or service.metadata.deletion_timestamp
        or spec.type != "ClusterIP"
        or spec.cluster_ip in (None, "", "None")
        or not spec.selector
        or spec.selector.get(workspaces.APP) != name
        or any(labels.get(k) != v for k, v in spec.selector.items())
        or name == workspaces.NAME
    ):
        return None
    for port in spec.ports or []:
        if port.protocol != "TCP" or port.name != "http" or port.target_port != "http":
            continue
        if not any(
            p.name == "http" and p.protocol == "TCP"
            for c in deployment.spec.template.spec.containers
            for p in c.ports or []
        ):
            continue
        host = name if row["environment"] == "dev" else f"{name}.{row['namespace']}.svc"
        return {
            "url": f"http://{host}:{port.port}",
            "port": port.port,
            "workspace": row["environment"] == "dev" and labels.get(workspaces.SERVICE_ACCESS) == "http",
        }
    return None


def access(api, settings, row, deployment):
    ns = row["namespace"]
    for service_obj in _pages(api.list_namespaced_service, ns):
        if service_obj.metadata.name != row["service"]:
            continue
        endpoint = internal_endpoint(service_obj, deployment, row)
        if endpoint and endpoint["workspace"]:
            endpoint["workspace"] = False
            if settings.workspace_enabled and workspaces.SERVICE_EGRESS in settings.workspace_egress:
                net = client.NetworkingV1Api(api.api_client)
                policies = list(_pages(net.list_namespaced_network_policy, ns))
                try:
                    workspaces.check_policies(
                        api.api_client.sanitize_for_serialization(policies), settings.workspace_egress
                    )
                except HTTPException:
                    return endpoint
                endpoint["workspace"] = True
        return endpoint
    return None


def read(settings, allowed, application=None, *, summary=False):
    if not allowed:
        return []
    production = (
        {k for k, v in catalog.read(settings.projects_file).items() if v.production and k in allowed}
        if getattr(settings, "projects_file", None)
        else set()
    )
    with _core_api(settings.kubernetes_mode, settings.kubeconfig) as api:
        rows = [
            {**row, "_uid": app["metadata"].get("uid")} if application else row
            for app in applications(api)
            if (row := service(app, allowed, settings.gitops_web_url, summary=summary))
            and (application is None or row["application"] == application)
            and (row["environment"] == "dev" or row["project"] in production)
        ]
        for row in rows:
            row["production_configured"] = row["project"] in production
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
                    row["stage"] = rollout_stage(deployment)
                    if summary:
                        continue
                    if row["managed"]:
                        mode = exposure(deployment)
                        row["exposure"] = mode
                        domain = getattr(settings, "apps_domain", None)
                        if domain and mode in ("authenticated", "public"):
                            row["external_url"] = f"https://{service_host(row['application'])}.{domain}/"
                    if application:
                        row["rollout"] = rollout(api, apps, ns, deployment)
                        try:
                            row["access"] = access(api, settings, row, deployment)
                        except (client.ApiException, OSError, HTTPError):
                            row["access"] = None
                    containers = deployment.spec.template.spec.containers
                    if row["managed"]:
                        row["pod_settings"] = pod_settings(containers)
                    images = list(dict.fromkeys(c.image for c in containers if c.image))
                    if images:
                        row["images"] = images
        return sorted(rows, key=lambda row: row["application"])
