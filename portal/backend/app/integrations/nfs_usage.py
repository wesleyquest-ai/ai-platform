"""Only report measurements for current bound claims. NFS statfs is filesystem-wide."""

import json
import math
import time

import httpx

from . import kubernetes, prometheus, workspaces


def claims(settings, namespace, owner):
    visible = {}
    with kubernetes._core_api(settings.kubernetes_mode, settings.kubeconfig) as api:
        for claim in kubernetes._pages(api.list_namespaced_persistent_volume_claim, namespace):
            meta, spec = claim.metadata, claim.spec
            if meta.deletion_timestamp or claim.status.phase != "Bound" or not spec.volume_name:
                continue
            if meta.name == "project-storage" and spec.storage_class_name == "nfs-project":
                visible[("projects", spec.volume_name)] = meta.name
            elif (
                owner
                and spec.storage_class_name == "nfs-workspace"
                and workspaces.valid_home(meta)
                and meta.labels[workspaces.OWNER] == owner
            ):
                visible[("workspaces", spec.volume_name)] = meta.name
            elif (
                meta.name == "shared-storage"
                and spec.volume_name == namespace.removesuffix("-dev") + "-shared"
            ):
                visible[("shared", "")] = meta.name
    return visible


async def read(url, namespace=None, visible=None):
    if not url:
        return {}
    now = time.time()
    selector = 'namespace="monitoring",service="nfs-usage"'
    metrics = "scan_timestamp_seconds|shared_used_bytes"
    if namespace:
        metrics += "|volume_used_bytes"
        selector += f",project_namespace=~{json.dumps('(' + namespace + '|)')}"
    else:
        metrics += "|capacity_bytes|available_bytes|scan_errors"
    query = f'{{__name__=~"platform_nfs_({metrics})",{selector}}}'
    try:
        async with httpx.AsyncClient(base_url=str(url).rstrip("/") + "/", timeout=4) as client:
            samples = await prometheus.query_vector(client, query, now)
        readings = {}
        volumes = {}
        for sample in samples:
            labels = sample.metric
            name = labels.get("__name__", "").removeprefix("platform_nfs_")
            value = int(prometheus.sample_value(sample))
            if name == "volume_used_bytes":
                key = (labels.get("kind"), labels.get("volume"))
                if visible and labels.get("project_namespace") == namespace and key in visible:
                    volumes[visible[key]] = value
            elif name in readings:
                return {}  # Don't combine independent collectors.
            else:
                readings[name] = value
        timestamp = readings.get("scan_timestamp_seconds", 0)
        if not 0 <= now - timestamp <= 900:
            return {}
        if namespace:
            if visible and ("shared", "") in visible and "shared_used_bytes" in readings:
                volumes["shared-storage"] = readings["shared_used_bytes"]
            return {"measured_at": timestamp, "used": volumes}
        return readings
    except (httpx.HTTPError, ValueError):
        return {}


async def history(url, window: str) -> dict[int, float | None]:
    duration, step = prometheus.WINDOWS[window]
    end = int(time.time()) // step * step
    selector = '{namespace="monitoring",service="nfs-usage"}'
    capacity = "platform_nfs_capacity_bytes" + selector
    available = "platform_nfs_available_bytes" + selector
    stamp = "platform_nfs_scan_timestamp_seconds" + selector
    query = f"({capacity} - {available}) and (time() - {stamp} >= 0) and (time() - {stamp} <= 900)"
    async with httpx.AsyncClient(base_url=str(url).rstrip("/") + "/", timeout=10) as client:
        rows = await prometheus.query_range(client, query, end - duration, end, step)
    if len(rows) > 1:
        raise ValueError("Multiple NFS collectors")
    if not rows:
        return {}
    known = {t: v for t, v in rows[0].values if math.isfinite(v) and v >= 0}
    return {t: known.get(t) for t in range(end - duration, end + 1, step)}
