"""Project manifests. Edit in ai-platform/portal/backend/app, sync with sync_renderer.py."""

import json
import re

import yaml

if __package__:
    from .cluster_config import POLICIES_DIR, PORTAL_OVERLAY
else:
    from cluster_config import POLICIES_DIR, PORTAL_OVERLAY

# Bump only when the generated manifest contract changes incompatibly.
FORMAT_VERSION = "9"
FORMAT_PATH = "projects/renderer-version"
TEMPLATES = ("application", "namespace", "policies")
INDEX = "projects/kustomization.yaml"
OVERLAY = PORTAL_OVERLAY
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
        "application": f"{POLICIES_DIR}/{key}-dev-policies.yaml",
    }


def production_paths(key):
    return {
        "namespace": f"projects/{key}/production-namespace/kustomization.yaml",
        "policies": f"projects/{key}/production/kustomization.yaml",
        "application": f"{POLICIES_DIR}/{key}-prod-policies.yaml",
    }


def namespace_entries(active):
    entries = []
    for key, project in active.items():
        entries.append(key + "/namespace")
        if project.get("production"):
            entries.append(key + "/production-namespace")
    return entries


def hard_limits(project, environment="development"):
    config = project[environment]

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
    storage = (config if environment == "production" else project).get("storageQuota")
    if storage:
        limits["requests.storage"] = f"{storage['requestsGi']}Gi"
        limits["persistentvolumeclaims"] = str(storage["claims"])
    return limits


LABEL = "platform.ai-platform.io/project"


def storage_paths(key):
    return {
        "volumes": f"projects/{key}/namespace/volumes.yaml",
        "claims": f"projects/{key}/policies/claims.yaml",
    }


def storage_objects(key, profile):
    """Shared directory is never a dynamic volume. NAS mappings are retained."""
    ns = development_namespace(key)
    server = profile["server"]
    if not re.fullmatch(r"[a-z0-9][a-z0-9.-]*", server) or profile["cleanup"] not in ("managed", "manual"):
        raise ValueError("Review NFS server and cleanup policy")
    if "exports" in profile and profile["cleanup"] != "manual":
        raise ValueError("Explicit NAS exports require manual cleanup")
    labels = {LABEL: key, "app.kubernetes.io/managed-by": "argocd"}
    for purpose in ("project", "shared"):
        shared = purpose == "shared"
        size = profile[purpose + "Gi"]
        if type(size) is not int or size < 1:
            raise ValueError("Invalid project storage size")
        export = profile["shared"] if shared else profile.get("exports", {}).get(key)
        if shared or "exports" in profile:
            if not export or not re.fullmatch(r"(/[a-zA-Z0-9_-]+)+", export):
                raise ValueError("Invalid NFS export for " + key)
        name = purpose + "-storage"
        spec = {
            "storageClassName": "" if export else "nfs-project",
            "accessModes": ["ReadOnlyMany" if shared else "ReadWriteMany"],
        }
        quantity = {"storage": f"{size}Gi"}
        if export:
            volume = key + ("-shared" if shared else "-storage")
            yield {
                "apiVersion": "v1",
                "kind": "PersistentVolume",
                "metadata": {"name": volume, "labels": labels.copy()},
                "spec": {
                    **spec,
                    "capacity": quantity,
                    "persistentVolumeReclaimPolicy": "Retain",
                    "claimRef": {"namespace": ns, "name": name},
                    "mountOptions": ["nfsvers=4.1", "hard"] + (["ro"] if shared else []),
                    "csi": {
                        "driver": "nfs.csi.k8s.io",
                        "readOnly": shared,
                        "volumeHandle": f"{server}#{export}#{volume}",
                        "volumeAttributes": {"server": server, "share": export},
                    },
                },
            }
            spec["volumeName"] = volume
        yield {
            "apiVersion": "v1",
            "kind": "PersistentVolumeClaim",
            "metadata": {
                "name": name,
                "namespace": ns,
                "labels": labels.copy(),
                "annotations": {
                    "argocd.argoproj.io/sync-options": "Prune=false,Delete=false",
                    "platform.ai-platform.io/cleanup": profile["cleanup"],
                },
            },
            "spec": {**spec, "resources": {"requests": quantity}},
        }


def minimum_storage(profile):
    """One 10Gi home plus both shares when NFS is enabled."""
    if profile:
        return 3, 10 + profile["projectGi"] + profile["sharedGi"]
    return 1, 10


PORTAL_CONFIG = f"{OVERLAY}/kustomization.yaml"
WORKSPACE_CONFIG = f"{OVERLAY}/workspace/kustomization.yaml"


def workspace_bases(overlay, component):
    if "workspace" not in yaml.safe_load(overlay or "{}").get("components", []):
        return []
    config = yaml.safe_load(component or "{}")
    for entry in config.get("patches", []):
        patch = yaml.safe_load(entry["patch"])
        if isinstance(patch, dict) and patch.get("metadata", {}).get("name") == "portal-backend":
            containers = patch["spec"]["template"]["spec"]["containers"]
            env = {e["name"]: e["value"] for c in containers if c["name"] == "api" for e in c["env"]}
            if env.get("PORTAL_WORKSPACE_ENABLED") != "true":
                break
            bases = ["../../base/workspace"]
            if "PORTAL_WORKSPACE_PULL_SECRET" in env:
                if env["PORTAL_WORKSPACE_PULL_SECRET"] != "workspace-pull":
                    raise ValueError("Expected the managed workspace-pull Secret")
                bases.append("../../base/workspace-pull")
            return bases
    raise ValueError("Regenerate the Portal workspace component")


def add_storage(outputs, project, profile, bases):
    key = project["id"]
    targets = paths(key)
    objects = list(storage_objects(key, profile))
    for part, kind, target in (
        ("volumes", "PersistentVolume", "namespace"),
        ("claims", "PersistentVolumeClaim", "policies"),
    ):
        path = storage_paths(key)[part]
        outputs[path] = yaml.safe_dump_all([o for o in objects if o["kind"] == kind], sort_keys=False)
        original = outputs[targets[target]]
        outputs[targets[target]] = original.replace("patches:", f"  - {part}.yaml\npatches:", 1)
    if bases:
        path = targets["policies"]
        outputs[path] = outputs[path].replace(
            "  - claims.yaml", "  - claims.yaml" + "".join("\n  - " + base for base in bases), 1
        )
    scope, app = yaml.safe_load_all(outputs[targets["application"]])
    if "../../base/workspace-pull" in bases:
        if {"group": "", "kind": "Secret"} not in scope["spec"]["namespaceResourceWhitelist"]:
            scope["spec"]["namespaceResourceWhitelist"].append({"group": "", "kind": "Secret"})
        app["spec"].setdefault("ignoreDifferences", []).append(
            {
                "group": "",
                "kind": "Secret",
                "name": "workspace-pull",
                "namespace": development_namespace(key),
                "jsonPointers": ["/data"],
            }
        )
        app["spec"]["syncPolicy"]["syncOptions"] = ["RespectIgnoreDifferences=true"]
    scope["spec"]["namespaceResourceWhitelist"].append({"group": "", "kind": "PersistentVolumeClaim"})
    outputs[targets["application"]] = yaml.safe_dump_all([scope, app], sort_keys=False)


def production_manifests(project, templates):
    key = project["id"]
    ns = key + "-prod"
    paths = production_paths(key)
    namespace = templates["namespace"].replace("__NAMESPACE__", ns).replace("__ID__", key)
    namespace = namespace.replace("value: development", "value: production")
    namespace += "commonAnnotations:\n  argocd.argoproj.io/sync-options: Prune=false\n"
    policies = {
        "apiVersion": "kustomize.config.k8s.io/v1beta1",
        "kind": "Kustomization",
        "namespace": ns,
        "resources": ["../../base/production", "../../base/portal-reader"],
    }
    quota = {
        "apiVersion": "v1",
        "kind": "ResourceQuota",
        "metadata": {"name": "project-capacity"},
        "spec": {"hard": hard_limits(project, "production")},
    }
    policy_yaml = yaml.safe_dump(policies, sort_keys=False) + "patches:\n  - patch: |-\n"
    policy_yaml += "".join("      " + line + "\n" for line in yaml.safe_dump(quota).splitlines())
    registration = (
        templates["application"]
        .replace("__NAMESPACE__", ns)
        .replace("__ID__", key)
        .replace("__PRUNE__", "Prune=false")
    )
    scope, app = yaml.safe_load_all(registration)
    app["spec"]["source"]["path"] = f"projects/{key}/production"
    scope["spec"]["namespaceResourceWhitelist"] = [
        item for item in scope["spec"]["namespaceResourceWhitelist"] if item["kind"] != "ServiceAccount"
    ]
    services = {
        "apiVersion": scope["apiVersion"],
        "kind": "AppProject",
        "metadata": {
            "name": ns + "-apps",
            "namespace": "argocd",
            "annotations": {"argocd.argoproj.io/sync-options": "Prune=false"},
        },
        "spec": {
            **scope["spec"],
            "namespaceResourceWhitelist": [
                {"group": "apps", "kind": "Deployment"},
                {"group": "", "kind": "Service"},
            ],
        },
    }
    return {
        paths["namespace"]: namespace,
        paths["policies"]: policy_yaml,
        paths["application"]: yaml.safe_dump_all([scope, app, services], sort_keys=False),
    }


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
    quota = project.get("storageQuota")
    claims, size = minimum_storage(templates.get("storage"))
    if not phase and quota and (quota["claims"] < claims or quota["requestsGi"] < size):
        raise ValueError(f"Set storageQuota claims >= {claims}, requestsGi >= {size}")
    if templates.get("storage"):
        add_storage(outputs, project, templates["storage"], templates.get("workspace", []))
    if project.get("production"):
        if phase:
            raise ValueError("Production must be decommissioned before deletion")
        outputs.update(production_manifests(project, templates))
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
