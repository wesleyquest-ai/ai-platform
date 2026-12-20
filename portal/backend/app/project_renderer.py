"""Project manifests. Edit in ai-platform/portal/backend/app, sync with sync_renderer.py."""

import json

import yaml

# Bump only when the generated manifest contract changes incompatibly.
FORMAT_VERSION = "4"
FORMAT_PATH = "projects/renderer-version"
TEMPLATES = ("application", "namespace", "policies")
INDEX = "projects/kustomization.yaml"
OVERLAY = "apps/portal/overlays/development"
CATALOG = f"{OVERLAY}/projects.json"
DELETED = f"{OVERLAY}/deleted.json"
PHASES = ("freeze", "release")
BLOCKED = (
    "pods",
    "persistentvolumeclaims",
    "count/deployments.apps",
    "count/replicasets.apps",
    "count/statefulsets.apps",
    "count/daemonsets.apps",
    "count/jobs.batch",
    "count/cronjobs.batch",
    "count/replicationcontrollers",
)


def development_namespace(key):
    return f"{key}-dev"


def marker(key):
    return f"projects/deleting/{key}.json"


POOL = f"{OVERLAY}/pool.json"


def paths(key):
    return {
        "namespace": f"projects/{key}/namespace/kustomization.yaml",
        "policies": f"projects/{key}/policies/kustomization.yaml",
        "application": f"clusters/onprem/project-policies/{key}-dev-policies.yaml",
    }


def hard_limits(project):
    config = project["development"]

    def cpu(n):
        return str(n // 1000) if n % 1000 == 0 else f"{n}m"

    def memory(n):
        return f"{n // 1024}Gi" if n % 1024 == 0 else f"{n}Mi"

    limits = {
        "requests.cpu": cpu(config["cpuRequestMillis"]),
        "requests.memory": memory(config["memoryRequestMiB"]),
        "limits.cpu": cpu(config["cpuLimitMillis"]),
        "limits.memory": memory(config["memoryLimitMiB"]),
        "pods": str(config["pods"]),
    }
    if "storageQuota" in project:
        storage = project["storageQuota"]
        limits["requests.storage"] = f"{storage['requestsGi']}Gi"
        limits["persistentvolumeclaims"] = str(storage["claims"])
    return limits


def manifests(project, templates, phase=None):
    key = project["id"]
    patch = {
        "apiVersion": "v1",
        "kind": "ResourceQuota",
        "metadata": {"name": "project-capacity"},
        "spec": {"hard": hard_limits(project)},
    }
    targets = paths(key)
    outputs = {
        path: templates[name].replace("__ID__", key).replace("__NAMESPACE__", development_namespace(key))
        for name, path in targets.items()
    }
    if phase is not None and phase not in PHASES:
        raise ValueError("Invalid deletion phase")
    guard = "Prune=true" if phase == "release" else "Prune=false"
    outputs[targets["namespace"]] += (
        "commonAnnotations:\n  argocd.argoproj.io/sync-options: " + guard + "\n"
    )
    outputs[targets["application"]] = outputs[targets["application"]].replace("__PRUNE__", guard)
    if phase:
        patch["spec"]["hard"].update(dict.fromkeys(BLOCKED, "0"))
        outputs[targets["policies"]] = outputs[targets["policies"]].replace(
            "  - ../../base/portal-reader", "  - ../../base/portal-reader\n  - ../../base/drain"
        )
    outputs[targets["policies"]] += "  - patch: |-\n" + "".join(
        "      " + line + "\n" for line in yaml.safe_dump(patch).splitlines()
    )
    return outputs


def index(entries):
    document = {
        "apiVersion": "kustomize.config.k8s.io/v1beta1",
        "kind": "Kustomization",
        "resources": sorted(entries, key=lambda entry: entry.split("/")[0]),
    }
    return yaml.safe_dump(document, sort_keys=False).replace("\n- ", "\n  - ")


def catalog(active):
    content = json.dumps(active, ensure_ascii=False, sort_keys=True, indent=2) + "\n"
    if len(content.encode()) > 950_000:
        raise ValueError("Catalog exceeds ConfigMap safety margin")
    return content
