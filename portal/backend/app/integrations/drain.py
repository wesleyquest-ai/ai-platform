"""Bounded drain passes. Only the GitOps controller can delete a Namespace."""

import json
import re

from fastapi import HTTPException
from kubernetes import client
from kubernetes.client.exceptions import ApiException

from ..project_renderer import BLOCKED, development_namespace
from .kubernetes import _TIMEOUT, _core_api, _pages

OPTION = "argocd.argoproj.io/sync-options"


def resources(api):
    apps = client.AppsV1Api(api.api_client)
    batch = client.BatchV1Api(api.api_client)
    return (
        (batch, "cron_job"),
        (batch, "job"),
        (apps, "deployment"),
        (apps, "stateful_set"),
        (apps, "daemon_set"),
        (apps, "replica_set"),
        (api, "replication_controller"),
        (api, "pod"),
    )


def inventory(api, key):
    return {
        kind: list(_pages(getattr(group, "list_namespaced_" + kind), development_namespace(key)))
        for group, kind in resources(api)
    }


def policy_objects(api, key):
    argo = client.CustomObjectsApi(api.api_client)
    for kind in ("applications", "appprojects"):
        try:
            yield argo.get_namespaced_custom_object(
                "argoproj.io",
                "v1alpha1",
                "argocd",
                kind,
                development_namespace(key) + "-policies",
                _request_timeout=_TIMEOUT,
            )
        except ApiException as exc:
            if exc.status != 404:
                raise
            yield None


def guarded(api, ns, key, *, released=False):
    expected = "Prune=true" if released else "Prune=false"
    if ns.metadata.deletion_timestamp or (ns.metadata.annotations or {}).get(OPTION) != expected:
        return False
    app, scope = policy_objects(api, key)
    return bool(
        app
        and scope
        and app["spec"]["destination"]["namespace"] == development_namespace(key)
        and app["spec"]["source"]["path"] == f"projects/{key}/policies"
        and all(x["metadata"].get("annotations", {}).get(OPTION) == expected for x in (app, scope))
    )


def require_automation(api):
    argo = client.CustomObjectsApi(api.api_client)
    for parent, path in (
        ("onprem-projects", "projects"),
        ("onprem-project-policies", "clusters/onprem/project-policies"),
    ):
        spec = argo.get_namespaced_custom_object(
            "argoproj.io", "v1alpha1", "argocd", "applications", parent, _request_timeout=_TIMEOUT
        )["spec"]
        auto = spec.get("syncPolicy", {}).get("automated") or {}
        if (
            spec.get("source", {}).get("path") != path
            or auto.get("enabled") is False
            or not auto.get("prune")
            or auto.get("allowEmpty")
        ):
            raise HTTPException(409, f"Check automatic prune and empty-app protection for {parent}.")


def dynamic(storage):
    return storage.get("project-storage", {}).get("pv", "").startswith("pvc-")


def validate_volumes(api, key, storage, released=False):
    namespace = development_namespace(key)
    classes = client.StorageV1Api(api.api_client)
    for name, claim in storage.items():
        pv = api.read_persistent_volume(claim["pv"], _request_timeout=_TIMEOUT)
        spec = pv.spec
        ref = spec.claim_ref
        if (
            pv.metadata.deletion_timestamp
            or not ref
            or ref.uid != claim["uid"]
            or ref.namespace != namespace
            or ref.name != name
            or not spec.csi
            or spec.csi.driver != "nfs.csi.k8s.io"
        ):
            raise HTTPException(409, "Check NFS volume ownership.")
        if name == "shared-storage":
            if (
                claim["pv"] != key + "-shared"
                or not spec.csi.read_only
                or spec.persistent_volume_reclaim_policy != "Retain"
                or (pv.metadata.annotations or {}).get(OPTION)
                != ("Prune=true" if released else "Prune=false")
            ):
                raise HTTPException(409, "Check shared volume protection.")
            continue
        sc = "nfs-project" if name == "project-storage" else "nfs-workspace"
        if name.startswith("ws-") and spec.storage_class_name == "nfs":
            sc = "nfs"
        params = classes.read_storage_class(sc, _request_timeout=_TIMEOUT).parameters
        volume = "pvc-" + claim["uid"]
        expected = "#".join(
            [params["server"], params["share"].strip("/"), namespace + "/" + volume, volume, ""]
        )
        if (
            spec.storage_class_name != sc
            or claim["pv"] != volume
            or spec.persistent_volume_reclaim_policy != "Delete"
            or spec.csi.volume_handle != expected
        ):
            raise HTTPException(409, "Check dynamic NFS volume path and deletion policy.")


def volumes_gone(api, storage):
    if dynamic(storage):
        for claim in storage.values():
            try:
                api.read_persistent_volume(claim["pv"], _request_timeout=_TIMEOUT)
                return False
            except ApiException as exc:
                if exc.status != 404:
                    raise
    return True


def storage_inventory(api, key, uid):
    managed = {}
    blocked = 0
    for claim in _pages(api.list_namespaced_persistent_volume_claim, development_namespace(key)):
        meta = getattr(claim, "metadata", None)
        if not meta or not uid:
            blocked += 1
            continue
        labels = meta.labels or {}
        wid = labels.get("com.coder.workspace.id", "")
        static = {"project-storage": key + "-storage", "shared-storage": key + "-shared"}
        if meta.name in static and labels.get("platform.ai-platform.io/project") == key:
            shared = meta.name == "shared-storage"
            valid = (
                (meta.annotations or {}).get("platform.ai-platform.io/cleanup") == "managed"
                and (meta.annotations or {}).get(OPTION) == "Prune=false,Delete=false"
                and (claim.spec.storage_class_name or "") == ("" if shared else "nfs-project")
                and claim.spec.volume_name == (static[meta.name] if shared else "pvc-" + str(meta.uid))
            )
        elif meta.name in static:
            valid = (
                (meta.annotations or {}).get("platform.ai-platform.io/nfs-namespace-uid") == uid
                and claim.spec.volume_name == static[meta.name]
                and not claim.spec.storage_class_name
            )
        else:
            valid = (
                claim.spec.storage_class_name in ("nfs", "nfs-workspace")
                and labels.get("app.kubernetes.io/name") == "coder-workspace"
                and re.fullmatch(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}", wid)
                and meta.name == "ws-" + wid
            )
        if valid and meta.uid and claim.spec.volume_name:
            managed[meta.name] = {"uid": meta.uid, "pv": claim.spec.volume_name}
        else:
            blocked += 1
    return blocked, managed


def cleanup_complete(api, key, uid, approved, current):
    name = "project-storage-cleanup"
    state = api.read_namespaced_config_map(name, "portal-dev", _request_timeout=_TIMEOUT)
    request = json.dumps({"namespace": uid, "claims": approved}, sort_keys=True)
    value = (state.data or {}).get(key)
    if value == "done-" + uid:
        return not current
    if not value:
        if current != approved:
            raise HTTPException(409, "Storage changed before cleanup.")
        api.patch_namespaced_config_map(
            name,
            "portal-dev",
            {"metadata": {"resourceVersion": state.metadata.resource_version}, "data": {key: request}},
            _request_timeout=_TIMEOUT,
        )
    elif value != request:
        raise HTTPException(409, "Unexpected storage cleanup request.")
    return False


def require_no_services(api, key):
    # An AppProject stays in place until all its Applications have been removed.
    scope = development_namespace(key) + "-apps"
    try:
        client.CustomObjectsApi(api.api_client).get_namespaced_custom_object(
            "argoproj.io", "v1alpha1", "argocd", "appprojects", scope, _request_timeout=_TIMEOUT
        )
    except ApiException as exc:
        if exc.status == 404:
            return
        raise
    raise HTTPException(409, f"Remove service Applications and AppProject {scope} before deletion.")


def preview(key, settings):
    with _core_api(settings.kubernetes_mode, settings.kubeconfig) as api:
        require_automation(api)
        require_no_services(api, key)
        ns = api.read_namespace(development_namespace(key), _request_timeout=_TIMEOUT)
        if not guarded(api, ns, key):
            raise HTTPException(409, "Sync project deletion protections in Argo CD first.")
        counts = {k: len(v) for k, v in inventory(api, key).items()}
        claims, managed = storage_inventory(api, key, ns.metadata.uid)
        if managed and not {"project-storage", "shared-storage"} <= managed.keys():
            claims += len(managed)
            managed = {}
        if dynamic(managed):
            validate_volumes(api, key, managed)
        elif managed:
            queue = api.read_namespaced_config_map(
                "project-storage-cleanup", "portal-dev", _request_timeout=_TIMEOUT
            )
            policy = (queue.metadata.annotations or {}).get("platform.ai-platform.io/cleanup")
            if policy != "approved-nfs" or (queue.data or {}).get(key):
                raise HTTPException(409, "Check NFS cleanup policy and pending storage requests.")
        return {"uid": ns.metadata.uid, "claims": claims, "storage": managed, "workloads": counts}


def frozen(api, key):
    for quota in _pages(api.list_namespaced_resource_quota, development_namespace(key)):
        if quota.metadata.name == "project-capacity" and quota.status:
            return all(
                (quota.status.hard or {}).get(k) == "0" and quota.spec.hard.get(k) == "0" for k in BLOCKED
            )
    return False


def drain_pass(api, key, *, stop, job=None):
    if not frozen(api, key):
        return False
    uid = (job or {}).get("namespace_uid")
    approved = (job or {}).get("storage_approval") or {}
    blocked, current = storage_inventory(api, key, uid)
    purge = (job or {}).get("phase") == "purge"
    if (
        blocked
        or any(approved.get(k) != v for k, v in current.items())
        or ((not purge or dynamic(approved)) and current != approved)
    ):
        raise HTTPException(409, "Unexpected or changed persistent volume claims.")
    objects = inventory(api, key)
    for group, kind in resources(api):
        if not objects[kind]:
            continue
        if stop:
            for obj in objects[kind][:10]:
                meta = obj.metadata
                if meta.deletion_timestamp:
                    continue
                # Use the workload's configured grace period. Never force finalizers.
                options = client.V1DeleteOptions(
                    propagation_policy="Foreground", preconditions=client.V1Preconditions(uid=meta.uid)
                )
                try:
                    getattr(group, "delete_namespaced_" + kind)(
                        meta.name, development_namespace(key), body=options, _request_timeout=_TIMEOUT
                    )
                except ApiException as exc:
                    if exc.status != 404:
                        raise
        return False
    if dynamic(approved):
        validate_volumes(
            api,
            key,
            approved,
            released=purge
            or (
                job["phase"] == "release"
                and (
                    api.read_namespace(
                        development_namespace(key), _request_timeout=_TIMEOUT
                    ).metadata.annotations
                    or {}
                ).get(OPTION)
                == "Prune=true"
            ),
        )
        return True
    if purge and approved:
        return cleanup_complete(api, key, uid, approved, current)
    return True


def observe(settings, job):
    key = job["project"]
    phase = job["phase"]
    with _core_api(settings.kubernetes_mode, settings.kubeconfig) as api:
        try:
            ns = api.read_namespace(development_namespace(key), _request_timeout=_TIMEOUT)
        except ApiException as exc:
            if phase == "verify" and exc.status == 404:
                return volumes_gone(api, job.get("storage_approval") or {}) and all(
                    obj is None for obj in policy_objects(api, key)
                )
            raise
        if ns.metadata.uid != job["namespace_uid"]:
            raise HTTPException(409, "Namespace identity changed. Stop and inspect the cluster.")
        if phase == "verify":
            return False
        require_automation(api)
        require_no_services(api, key)
        if phase == "release":
            # A previous commit may have succeeded before the worker restarted.
            if not (guarded(api, ns, key) or guarded(api, ns, key, released=True)):
                return False
        elif not guarded(api, ns, key, released=phase == "purge"):
            return False
        if phase == "freeze":
            blocked, current = storage_inventory(api, key, ns.metadata.uid)
            if blocked or current != (job.get("storage_approval") or {}):
                raise HTTPException(409, "Resolve persistent volume claims first.")
            return True
        return drain_pass(api, key, stop=phase == "drain", job=job)
