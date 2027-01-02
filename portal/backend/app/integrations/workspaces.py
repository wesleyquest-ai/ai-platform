"""Disposable compute, stable owner-bound NFS claims. No client-supplied manifests."""

import base64
import json
import re
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from pathlib import Path
from typing import Literal
from uuid import uuid4

from fastapi import HTTPException
from kubernetes import client
from kubernetes.client.exceptions import ApiException
from kubernetes.config import ConfigException
from pydantic import BaseModel, ConfigDict, Field, model_validator
from urllib3.exceptions import HTTPError

from ..project_renderer import development_namespace
from .kubernetes import _TIMEOUT, _core_api, _pages, _pod, node_assets

APP = "app.kubernetes.io/name"
INSTANCE = "app.kubernetes.io/instance"
OWNER = "platform.ai-platform.io/owner"
RESTART = "platform.ai-platform.io/restart"
SPEC = "platform.ai-platform.io/workspace"
NAME = "portal-workspace"
SERVICE_ACCESS = "platform.ai-platform.io/workspace-access"
SERVICE_SELECTOR = {
    "matchLabels": {SERVICE_ACCESS: "http"},
    "matchExpressions": [{"key": APP, "operator": "NotIn", "values": [NAME]}],
}
HTTP_PORTS = [{"protocol": "TCP", "port": "http"}]
SERVICE_EGRESS = {"to": [{"podSelector": SERVICE_SELECTOR}], "ports": HTTP_PORTS}
SERVICE_INGRESS = {
    "podSelector": SERVICE_SELECTOR,
    "policyTypes": ["Ingress"],
    "ingress": [{"from": [{"podSelector": {"matchLabels": {APP: NAME}}}], "ports": HTTP_PORTS}],
}
HOME_PATH = "/home/workspace"
PULL_CONFIG = Path("/etc/portal/workspace-pull/.dockerconfigjson")


class Resources(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    name: str = Field(pattern=r"^[a-z][a-z0-9-]{0,31}$")
    image: str = Field(min_length=1, max_length=80)
    cpu: int = Field(ge=100, le=128000)
    memory: int = Field(ge=256, le=1048576)
    gpu: int = Field(ge=0, le=16)
    home: int = Field(ge=1, le=4096)


class NewWorkspace(Resources):
    starter: Literal["blank", "fastapi"] = "blank"

    @model_validator(mode="after")
    def check_image(self):
        if self.starter == "fastapi" and self.image != "python":
            raise ValueError("FastAPI requires the Python workspace image.")
        return self


class Options(NewWorkspace):
    # Existing PVC annotations may include the retired Git starter and remote.

    starter: Literal["blank", "fastapi", "git"] = "blank"
    repository: str = Field(
        default="",
        max_length=256,
        pattern=r"^https://(github[.]com|gitlab[.]com)/[a-zA-Z0-9_][a-zA-Z0-9_.-]*(/[a-zA-Z0-9_][a-zA-Z0-9_.-]*)+$",
    )

    @model_validator(mode="after")
    def check_starter(self):
        if self.starter == "git" and not self.repository:
            raise ValueError("Enter a Git repository.")
        if self.repository:
            if self.starter == "blank":
                raise ValueError("Choose a starter before specifying a repository.")
            if self.repository.startswith("https://github.com/"):
                if self.repository.count("/") != 4:
                    raise ValueError("Use a GitHub repository URL.")
            elif self.starter == "fastapi":
                raise ValueError("The FastAPI workflow requires GitHub.")
        return self


class SettingsEdit(Resources):
    version: str = Field(min_length=1, max_length=128)


@contextmanager
def connect(ctx, project, owner):
    s = ctx.settings
    try:
        with _core_api(s.kubernetes_mode, s.kubeconfig) as api:
            yield Workspaces(
                api,
                project,
                owner,
                s.workspace_images,
                s.workspace_pull_secret,
                s.workspace_egress,
                s.workspace_architecture,
                s.workspace_image_notes,
            )
    except ApiException as exc:
        if exc.status in (409, 422):
            raise HTTPException(409, "Resource conflict. Refresh the workspace list.") from exc
        raise HTTPException(503, "Check workspace permissions, project quotas and storage.") from exc
    except (HTTPError, ConfigException, OSError) as exc:
        raise HTTPException(503, "Workspace cluster unavailable.") from exc


def identity(issuer, subject):
    return sha256(json.dumps([issuer, subject]).encode()).hexdigest()[:48]


def valid_home(meta):
    labels = meta.labels or {}
    return bool(
        labels.get(APP) == NAME
        and re.fullmatch(r"ws-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", meta.name)
        and labels.get(INSTANCE) == meta.name
        and re.fullmatch("[a-f0-9]{48}", labels.get(OWNER, ""))
    )


def check_policies(policies, expected_egress=None):
    # Policies are additive. Verify the site grant separately from the baseline deny policy.
    rules = {p["metadata"]["name"]: p["spec"] for p in policies}
    ws = rules.get(NAME, {})
    network = rules.pop("workspace-egress", None)
    if network is not None:
        if (
            network.get("podSelector") != {"matchLabels": {APP: NAME}}
            or network.get("policyTypes") != ["Egress"]
            or network.get("ingress")
            or (network.get("egress") or []) != (expected_egress or [])
        ):
            raise HTTPException(409, "Review workspace egress policy before starting.")
    elif expected_egress:
        raise HTTPException(409, "Wait for the workspace egress policy.")
    service = rules.pop("workspace-service-ingress", None)
    if service is not None and service != SERVICE_INGRESS:
        raise HTTPException(409, "Review workspace service access before starting.")
    if SERVICE_EGRESS in (expected_egress or []) and not service:
        raise HTTPException(409, "Wait for workspace service access policies.")
    gateway = rules.pop("service-gateway", None)
    if gateway is not None and gateway.get("podSelector", {}).get("matchExpressions") != [
        {"key": APP, "operator": "NotIn", "values": [NAME]},
        {
            "key": "platform.ai-platform.io/http-access",
            "operator": "In",
            "values": ["authenticated", "public"],
        },
    ]:
        raise HTTPException(409, "Review service gateway isolation before starting.")
    local = rules.get("allow-same-namespace-ingress", {})
    excluded = {"matchExpressions": [{"key": APP, "operator": "NotIn", "values": [NAME]}]}
    selectors = (
        excluded,
        {
            "matchExpressions": [
                *excluded["matchExpressions"],
                {"key": "platform.ai-platform.io/pipeline", "operator": "DoesNotExist"},
            ]
        },
    )
    # During rollout a namespace can still have the previous policy set.
    deny = rules.pop("default-deny", None)
    if deny is not None and (
        deny.get("podSelector") != {}
        or set(deny.get("policyTypes", [])) != {"Ingress", "Egress"}
        or deny.get("ingress")
        or deny.get("egress")
    ):
        raise HTTPException(409, "Review namespace isolation before starting.")
    outbound = rules.pop("service-egress", None)
    if outbound is not None and (
        outbound.get("podSelector") not in selectors
        or outbound.get("policyTypes") != ["Egress"]
        or outbound.get("ingress")
    ):
        raise HTTPException(409, "Review service egress isolation before starting.")
    portal = {
        "namespaceSelector": {"matchLabels": {"kubernetes.io/metadata.name": "portal"}},
        "podSelector": {"matchLabels": {APP: "portal-backend"}},
    }
    if (
        ws.get("podSelector") != {"matchLabels": {APP: NAME}}
        or set(ws.get("policyTypes", [])) != {"Ingress", "Egress"}
        or ws.get("egress")
        or ws.get("ingress") != [{"from": [portal], "ports": [{"port": 8080, "protocol": "TCP"}]}]
        or local.get("podSelector") not in selectors
        or any(
            not rule.get("podSelector", {}).get("matchLabels", {}).get(APP)
            or rule["podSelector"]["matchLabels"][APP] == NAME
            for key, rule in rules.items()
            if key not in (NAME, "allow-same-namespace-ingress")
        )
    ):
        raise HTTPException(409, "Review workspace isolation policies before starting.")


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


def optional(read, *args):
    try:
        return read(*args, _request_timeout=_TIMEOUT)
    except ApiException as exc:
        if exc.status != 404:
            raise
        return None


def owned(resource, home):
    if resource and not any(
        ref.uid == home.metadata.uid and ref.kind == "PersistentVolumeClaim"
        for ref in resource.metadata.owner_references or []
    ):
        raise HTTPException(409, "Workspace resource ownership mismatch.")
    return resource


def placements(core, namespace, selector):
    result = {}
    assets = None
    for pod in core.list_namespaced_pod(
        namespace, label_selector=selector, _request_timeout=_TIMEOUT
    ).items:
        instance = (pod.metadata.labels or {}).get(INSTANCE)
        if not instance or pod.metadata.deletion_timestamp:
            continue
        status = _pod(pod)
        if status.phase in ("Succeeded", "Failed"):
            continue
        row = status.model_dump(include={"name", "node_name", "phase", "reason"})
        if status.node_name:
            if assets is None:
                assets = node_assets(core)
            if asset := assets.get(status.node_name):
                row["node_asset_id"] = asset
        if status.phase == "Running" and (started := getattr(pod.status, "start_time", None)):
            row["started_at"] = started.isoformat()
        if status.phase == "Pending" and (created := getattr(pod.metadata, "creation_timestamp", None)):
            row["delayed"] = datetime.now(UTC) - created >= timedelta(minutes=5)
        # Scheduler messages can include other tenants' topology. Return known causes only.
        for condition in pod.status.conditions or [] if pod.status else []:
            if condition.type != "PodScheduled" or condition.status != "False":
                continue
            reasons = {
                "Insufficient cpu": "cpu",
                "Insufficient memory": "memory",
                "Insufficient nvidia.com/gpu": "gpu",
                "unbound immediate PersistentVolumeClaims": "storage",
            }
            causes = [code for text, code in reasons.items() if text in (condition.message or "")]
            if causes:
                row["causes"] = causes
        result.setdefault(instance, []).append(row)
    return result


class Workspaces:
    def __init__(
        self,
        api,
        project,
        owner,
        images,
        pull_secret=None,
        egress=None,
        architecture="amd64",
        image_notes=None,
    ):
        self.image_notes = image_notes or {}
        self.architecture = architecture
        self.core = api
        self.apps = client.AppsV1Api(api.api_client)
        self.ns = development_namespace(project)
        self.owner = owner
        self.images = images
        self.pull_secret = pull_secret
        self.egress = egress

    def require(self, name):
        home = optional(self.core.read_namespaced_persistent_volume_claim, name, self.ns)
        if (
            not home
            or not valid_home(home.metadata)
            or home.metadata.labels[OWNER] != self.owner
            or (home.spec.storage_class_name != "nfs-workspace" or home.metadata.deletion_timestamp)
        ):
            raise HTTPException(404, "Workspace not found.")
        return home

    def deployment(self, home):
        return owned(optional(self.apps.read_namespaced_deployment, home.metadata.name, self.ns), home)

    def running_pod(self, name):
        home = self.require(name)
        if not self.deployment(home):
            return None
        selector = f"{APP}={NAME},{OWNER}={self.owner},{INSTANCE}={name}"
        pods = self.core.list_namespaced_pod(self.ns, label_selector=selector, _request_timeout=_TIMEOUT)
        running = [
            p.metadata.name
            for p in pods.items
            if not p.metadata.deletion_timestamp and p.status.phase == "Running"
        ]
        return running[0] if len(running) == 1 else None

    def list(self):
        selector = f"{APP}={NAME},{OWNER}={self.owner}"
        rows = []
        deployments = {
            d.metadata.name: d
            for d in self.apps.list_namespaced_deployment(
                self.ns, label_selector=selector, _request_timeout=_TIMEOUT
            ).items
        }
        # Placement is supplemental. Keep workspace controls usable when pod reads fail.
        try:
            placement = placements(self.core, self.ns, selector) if deployments else {}
        except (ApiException, HTTPError, OSError):
            placement = None
        for home in self.core.list_namespaced_persistent_volume_claim(
            self.ns, label_selector=selector, _request_timeout=_TIMEOUT
        ).items:
            meta = home.metadata
            if not valid_home(meta) or meta.labels[OWNER] != self.owner:
                continue
            dep = owned(deployments.get(meta.name), home)
            state = "Stopped"
            if meta.deletion_timestamp:
                state = "Deleting"
            elif dep:
                state = (
                    "Stopping"
                    if dep.metadata.deletion_timestamp
                    else ("Running" if dep.status.ready_replicas else "Starting")
                )
            pods = (placement.get(meta.name, []) if placement is not None else None) if dep else []
            rows.append(
                {
                    "id": meta.name,
                    "state": state,
                    "version": getattr(meta, "resource_version", None),
                    "storage_ready": getattr(getattr(home, "status", None), "phase", None) == "Bound",
                    "pods": pods,
                    **Options.model_validate_json(meta.annotations[SPEC]).model_dump(
                        exclude_defaults=True, exclude={"repository"}
                    ),
                }
            )
        return {
            "items": rows,
            "images": sorted(self.images),
            "image_info": {
                key: {"digest": value.split("@")[-1][:19], "notes": self.image_notes.get(key, "")}
                for key, value in self.images.items()
            },
        }

    def check_policy(self):
        policies = client.NetworkingV1Api(self.core.api_client).list_namespaced_network_policy(
            self.ns, _request_timeout=_TIMEOUT
        )
        check_policies(self.core.api_client.sanitize_for_serialization(policies.items), self.egress)

    def ensure_pull_secret(self):
        if not self.pull_secret:
            return
        try:
            auths = json.loads(PULL_CONFIG.read_bytes())["auths"]
            registries = {image.split("/", 1)[0] for image in self.images.values()}
            if not isinstance(auths, dict) or set(auths) != registries:
                raise ValueError
            for registry, entry in auths.items():
                auth = entry["auth"]
                if not isinstance(auth, str):
                    raise ValueError
                user, _, password = base64.b64decode(auth, validate=True).partition(b":")
                if not user or not password:
                    raise ValueError
                auths[registry] = {"auth": auth}
        except (OSError, ValueError, KeyError, TypeError):
            raise HTTPException(503, "Check the site workspace registry credential.") from None
        secret = optional(self.core.read_namespaced_secret, self.pull_secret, self.ns)
        if (
            not secret
            or secret.type != "kubernetes.io/dockerconfigjson"
            or (secret.metadata.labels or {}).get(APP) != NAME
            or secret.metadata.deletion_timestamp
        ):
            raise HTTPException(409, "Wait for the managed workspace pull Secret.")
        payload = base64.b64encode(json.dumps({"auths": auths}, sort_keys=True).encode()).decode()
        if (secret.data or {}).get(".dockerconfigjson") == payload:
            return
        self.core.patch_namespaced_secret(
            self.pull_secret,
            self.ns,
            [
                {
                    "op": "test",
                    "path": "/metadata/resourceVersion",
                    "value": secret.metadata.resource_version,
                },
                {"op": "add", "path": "/data", "value": {".dockerconfigjson": payload}},
            ],
            _request_timeout=_TIMEOUT,
        )

    def existing_home(self, options):
        matches = []
        for home in self.core.list_namespaced_persistent_volume_claim(
            self.ns, label_selector=f"{APP}={NAME},{OWNER}={self.owner}", _request_timeout=_TIMEOUT
        ).items:
            meta = home.metadata
            if not valid_home(meta) or meta.labels[OWNER] != self.owner:
                continue
            try:
                saved = Options.model_validate_json((meta.annotations or {})[SPEC])
            except (KeyError, ValueError) as exc:
                raise HTTPException(409, "Cannot verify existing workspace settings.") from exc
            if saved.name == options.name:
                matches.append((home, saved))
        if not matches:
            return None
        if len(matches) != 1 or matches[0][1] != options:
            raise HTTPException(
                409, "Workspace name already used. Check your workspaces or use another name."
            )
        home = matches[0][0]
        if home.metadata.deletion_timestamp or home.spec.storage_class_name != "nfs-workspace":
            raise HTTPException(409, "Workspace home unavailable. Refresh the workspace list.")
        return home

    def check_gpu(self, options):
        # Only reject impossible GPU requests, not temporarily busy GPUs.
        if options.gpu and not any(
            (n.metadata.labels or {}).get("kubernetes.io/arch") == self.architecture
            and n.status
            and int((n.status.allocatable or {}).get("nvidia.com/gpu", 0)) >= options.gpu
            for n in _pages(self.core.list_node)
        ):
            raise HTTPException(422, "No compatible node advertises this many NVIDIA GPUs.")

    def configure(self, home, edit: SettingsEdit):
        meta = home.metadata
        saved = Options.model_validate_json(meta.annotations[SPEC])
        if meta.resource_version != edit.version or self.deployment(home):
            raise HTTPException(409, "Refresh and edit a stopped workspace.")
        if (saved.name, saved.home) != (edit.name, edit.home):
            raise HTTPException(422, "Workspace name and home size are fixed.")
        if edit.image not in self.images:
            raise HTTPException(422, "Select an approved workspace image.")
        self.check_gpu(edit)
        if saved.starter == "fastapi" and edit.image != saved.image:
            raise HTTPException(422, "Keep the Python image for this starter.")
        options = saved.model_copy(update=edit.model_dump(exclude={"version"}))
        path = "/metadata/annotations/" + SPEC.replace("~", "~0").replace("/", "~1")
        self.core.patch_namespaced_persistent_volume_claim(
            meta.name,
            self.ns,
            [
                {"op": "test", "path": "/metadata/resourceVersion", "value": edit.version},
                {"op": "replace", "path": path, "value": options.model_dump_json(exclude_defaults=True)},
            ],
            _request_timeout=_TIMEOUT,
        )

    def create(self, options):
        if options.image not in self.images:
            raise HTTPException(422, "Select an approved workspace image.")
        for name, sc in (("project-storage", "nfs-project"), ("shared-storage", "")):
            claim = optional(self.core.read_namespaced_persistent_volume_claim, name, self.ns)
            if not claim or claim.status.phase != "Bound" or (claim.spec.storage_class_name or "") != sc:
                raise HTTPException(409, "Project NFS claims must be bound first.")
        self.check_policy()
        self.ensure_pull_secret()
        home = self.existing_home(options)
        if home is None:
            self.check_gpu(options)
            home = self.core.create_namespaced_persistent_volume_claim(
                self.ns, claim_manifest(self.owner, options), _request_timeout=_TIMEOUT
            )
        else:
            dep = self.deployment(home)
            if dep:
                if dep.metadata.deletion_timestamp:
                    raise HTTPException(409, "Workspace is stopping. Refresh the workspace list.")
                return home.metadata.name
        try:
            self.start(home)
        except (ApiException, HTTPError, OSError) as exc:
            # A timed-out write may already have succeeded. Never delete its home.
            raise HTTPException(
                503,
                "Could not confirm startup. Your home was kept. Refresh and use Start if stopped.",
            ) from exc
        return home.metadata.name

    def start(self, home):
        name = home.metadata.name
        options = Options.model_validate_json(home.metadata.annotations[SPEC])
        if options.image not in self.images:
            raise HTTPException(409, "Image no longer approved.")
        service, deploy = workloads(
            home, options, self.images[options.image], self.pull_secret, self.architecture
        )
        live = owned(optional(self.core.read_namespaced_service, name, self.ns), home)
        if not live:
            self.core.create_namespaced_service(self.ns, service, _request_timeout=_TIMEOUT)
        self.apps.create_namespaced_deployment(self.ns, deploy, _request_timeout=_TIMEOUT)

    def change(self, name, action):
        self.change_home(self.require(name), action)

    def change_home(self, home, action, *, operation_id=None):
        name = home.metadata.name
        dep = self.deployment(home)
        if action == "delete":
            if dep:
                raise HTTPException(409, "Stop the workspace before deleting its home.")
            self.core.delete_namespaced_persistent_volume_claim(
                name, self.ns, body={"preconditions": {"uid": home.metadata.uid}}, _request_timeout=_TIMEOUT
            )
        elif action == "start" and not dep:
            self.check_policy()
            self.ensure_pull_secret()
            self.start(home)
        elif action == "stop" and dep:
            self.stop_deployment(name, dep)
        elif action == "restart" and dep and not dep.metadata.deletion_timestamp:
            self.check_policy()
            self.apps.patch_namespaced_deployment(
                name,
                self.ns,
                {
                    "metadata": {"resourceVersion": dep.metadata.resource_version},
                    "spec": {
                        "template": {"metadata": {"annotations": {RESTART: str(operation_id or uuid4())}}}
                    },
                },
                _request_timeout=_TIMEOUT,
            )
        else:
            raise HTTPException(409, "Workspace state changed. Refresh and try again.")

    def stop_deployment(self, name, dep):
        self.apps.delete_namespaced_deployment(
            name,
            self.ns,
            body={"propagationPolicy": "Foreground", "preconditions": {"uid": dep.metadata.uid}},
            _request_timeout=_TIMEOUT,
        )
