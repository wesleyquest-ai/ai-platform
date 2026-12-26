"""Bounded, non-persistent log snapshots for a single authorized project pod."""

import re

from fastapi import HTTPException
from kubernetes.client.exceptions import ApiException
from kubernetes.config import ConfigException
from urllib3.exceptions import HTTPError

from . import kubernetes, workspaces

_SECRET = re.compile(
    r"""(?i)(["']?(?:authorization|cookie|[\w-]{0,64}(?:password|secret|token|api[_-]?key))["']?\s*[:=]\s*)"""
    r"""(?:"[^"]*"|'[^']*'|[^\n]+)"""
)
_BEARER = re.compile(r"(?i)\b(bearer|basic)\s+\S+")
_KEY = re.compile(r"-----BEGIN [^-\n]*PRIVATE KEY-----.*?(?:-----END [^-\n]*PRIVATE KEY-----|\Z)", re.S)


def redact(text: str) -> str:
    text = _KEY.sub("[redacted]", text)
    text = _SECRET.sub(r"\1[redacted]", text)
    return _BEARER.sub("[redacted]", text)


def snapshot(settings, namespace, name, container, previous, owner):
    try:
        with kubernetes._core_api(settings.kubernetes_mode, settings.kubeconfig) as core:
            pods = core.list_namespaced_pod(
                namespace, field_selector=f"metadata.name={name}", _request_timeout=kubernetes._TIMEOUT
            ).items
            if len(pods) != 1 or pods[0].metadata.name != name:
                raise HTTPException(404, "Pod no longer available.")
            pod = pods[0]
            labels = pod.metadata.labels or {}
            if labels.get(workspaces.APP) == workspaces.NAME or workspaces.OWNER in labels:
                if not owner or labels.get(workspaces.OWNER) != owner:
                    raise HTTPException(403, "Only the workspace owner can read these logs.")
            names = [c.name for c in pod.spec.containers + (pod.spec.init_containers or [])]
            selected = container if container is not None else names[0]
            if selected not in names:
                raise HTTPException(404, "Container no longer available.")
            result = {"containers": names, "container": selected, "text": "", "notice": None}
            try:
                text = core.read_namespaced_pod_log(
                    name,
                    namespace,
                    container=selected,
                    previous=previous,
                    timestamps=True,
                    tail_lines=300,
                    limit_bytes=65536,
                    _request_timeout=kubernetes._TIMEOUT,
                )
            except ApiException as exc:
                if exc.status != 400:
                    raise
                result["notice"] = (
                    "No previous container logs available."
                    if previous
                    else "Logs unavailable. Check pod status and events."
                )
            else:
                result["text"] = redact(text or "")
            return result
    except (ApiException, ConfigException, HTTPError, OSError) as exc:
        raise HTTPException(
            503, "Cannot read pod logs. Check pod status and portal-reader access."
        ) from exc
