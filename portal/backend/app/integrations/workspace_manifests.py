"""Build Kubernetes resources for a workspace without cluster access."""

from uuid import uuid4

APP = "app.kubernetes.io/name"
INSTANCE = "app.kubernetes.io/instance"
OWNER = "platform.ai-platform.io/owner"
RESTART = "platform.ai-platform.io/restart"
SPEC = "platform.ai-platform.io/workspace"
NAME = "portal-workspace"
HOME_PATH = "/home/workspace"


def claim_manifest(owner, options):
    name = "ws-" + str(uuid4())
    return {
        "apiVersion": "v1",
        "kind": "PersistentVolumeClaim",
        "metadata": {
            "name": name,
            "labels": {APP: NAME, INSTANCE: name, OWNER: owner},
            "annotations": {SPEC: options.model_dump_json(exclude_defaults=True)},
        },
        "spec": {
            "storageClassName": "nfs-workspace",
            "accessModes": ["ReadWriteMany"],
            "resources": {"requests": {"storage": f"{options.home}Gi"}},
        },
    }


def workloads(home, options, image, pull_secret=None, architecture="amd64"):
    meta = home.metadata
    labels = {APP: NAME, INSTANCE: meta.name, OWNER: meta.labels[OWNER]}
    metadata = {
        "name": meta.name,
        "labels": labels,
        "ownerReferences": [
            {"apiVersion": "v1", "kind": "PersistentVolumeClaim", "name": meta.name, "uid": meta.uid}
        ],
    }
    service = {
        "apiVersion": "v1",
        "kind": "Service",
        "metadata": metadata,
        "spec": {"selector": labels, "ports": [{"port": 8080, "targetPort": 8080}]},
    }
    resources = {"cpu": f"{options.cpu}m", "memory": f"{options.memory}Mi"}
    if options.gpu:
        resources["nvidia.com/gpu"] = str(options.gpu)
    mounts = [
        ("home", meta.name, HOME_PATH),
        ("project", "project-storage", "/project"),
        ("shared", "shared-storage", "/shared"),
    ]
    pod = {
        "nodeSelector": {"kubernetes.io/arch": architecture},
        "automountServiceAccountToken": False,
        "enableServiceLinks": False,
        "securityContext": {
            "runAsNonRoot": True,
            "runAsUser": 1000,
            "runAsGroup": 1000,
            "seccompProfile": {"type": "RuntimeDefault"},
        },
        "containers": [
            {
                "name": "editor",
                "image": image,
                "command": ["code-server"],
                "args": [
                    "--auth",
                    "none",
                    "--bind-addr",
                    "0.0.0.0:8080",
                    "--disable-telemetry",
                    "--disable-update-check",
                    HOME_PATH,
                ],
                "readinessProbe": {"httpGet": {"path": "/healthz", "port": 8080}},
                "resources": {"limits": resources, "requests": resources},
                "securityContext": {"allowPrivilegeEscalation": False, "capabilities": {"drop": ["ALL"]}},
                "volumeMounts": [
                    {"name": k, "mountPath": path, "readOnly": k == "shared"} for k, _, path in mounts
                ],
            }
        ],
        "volumes": [
            {"name": k, "persistentVolumeClaim": {"claimName": claim, "readOnly": k == "shared"}}
            for k, claim, _ in mounts
        ],
    }
    if options.starter == "fastapi":
        editor = pod["containers"][0]
        editor["command"] = ["start-fastapi"]
        editor["args"].insert(0, options.repository)
    if pull_secret:
        pod["imagePullSecrets"] = [{"name": pull_secret}]
    deployment = {
        "apiVersion": "apps/v1",
        "kind": "Deployment",
        "metadata": metadata,
        "spec": {
            "replicas": 1,
            "strategy": {"type": "Recreate"},
            "selector": {"matchLabels": labels},
            "template": {"metadata": {"labels": labels}, "spec": pod},
        },
    }
    return service, deployment
