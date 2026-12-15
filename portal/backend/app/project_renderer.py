"""Project manifests. Edit in ai-platform/portal/backend/app, sync with sync_renderer.py."""

import json

import yaml

# Bump only when the generated manifest contract changes incompatibly.
FORMAT_VERSION = "2"
FORMAT_PATH = "projects/renderer-version"
TEMPLATES = ("application", "namespace", "policies")
INDEX = "projects/kustomization.yaml"
OVERLAY = "apps/portal/overlays/development"
CATALOG = f"{OVERLAY}/projects.json"
DELETED = f"{OVERLAY}/deleted.json"
RETIRED = f"{OVERLAY}/retired.json"
POOL = f"{OVERLAY}/pool.json"


def paths(key):
    return {
        "namespace": f"projects/{key}/namespace/kustomization.yaml",
        "policies": f"projects/{key}/policies/kustomization.yaml",
        "application": f"clusters/onprem/project-policies/{key}-policies.yaml",
    }


def hard_limits(config, retired=False):
    def cpu(n):
        return str(n // 1000) if n % 1000 == 0 else f"{n}m"

    def memory(n):
        return f"{n // 1024}Gi" if n % 1024 == 0 else f"{n}Mi"

    return {
        "requests.cpu": cpu(config["cpuRequestMillis"]),
        "requests.memory": memory(config["memoryRequestMiB"]),
        "limits.cpu": cpu(config["cpuLimitMillis"]),
        "limits.memory": memory(config["memoryLimitMiB"]),
        "pods": "0" if retired else str(config["pods"]),
    }


def manifests(project, templates, retired=False):
    key = project["id"]
    patch = {
        "apiVersion": "v1",
        "kind": "ResourceQuota",
        "metadata": {"name": "project-capacity"},
        "spec": {"hard": hard_limits(project["development"], retired)},
    }
    targets = paths(key)
    outputs = {path: templates[name].replace("__ID__", key) for name, path in targets.items()}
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
