"""Shared storage configuration. Sync with GitOps using sync_renderer.py."""

import ipaddress
import re

import yaml

if __package__:
    from .cluster_config import CLUSTER_DIR, CLUSTER_ID
else:
    from cluster_config import CLUSTER_DIR, CLUSTER_ID

STORAGE = f"{CLUSTER_DIR}/config/storage.yaml"
NFS = f"{CLUSTER_DIR}/config/nfs.yaml"


def classes(text):
    try:
        config = yaml.safe_load(text or "")
    except yaml.YAMLError as exc:
        raise ValueError("Invalid storage.yaml") from exc
    if not isinstance(config, dict) or set(config) != {"storage"}:
        raise ValueError("Expected storage in storage.yaml")
    choices = config["storage"]
    if not isinstance(choices, dict) or set(choices) != {"workspace", "database"}:
        raise ValueError("Expected storage.workspace and storage.database")
    result = {}
    for role, entry in choices.items():
        if not isinstance(entry, dict) or set(entry) != {"storageClass"}:
            raise ValueError(f"Expected storage.{role}.storageClass")
        name = entry["storageClass"]
        if role == "workspace" and name == "nfs-workspace":
            result[role] = name
            continue
        if (
            not isinstance(name, str)
            or len(name) > 253
            or not all(
                re.fullmatch("[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", part) for part in name.split(".")
            )
            or (name != "local-path" and not name.endswith("-retain"))
        ):
            raise ValueError(
                f"Invalid storage.{role}.storageClass: use local-path or a DNS name ending in -retain"
            )
        result[role] = name
    return result


def require(ok, message):
    if not ok:
        raise ValueError(message)


def validate(config):
    require(isinstance(config, dict), "Invalid nfs.yaml")
    keys = {"backend", "server", "rootPath", "projects", "projectGi", "sharedGi"}
    if "storageId" in config:
        keys.add("storageId")
        require(
            isinstance(config["storageId"], str)
            and re.fullmatch(r"[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?", config["storageId"]),
            "Invalid NFS storageId",
        )
    managed = config.get("backend") == "managed-nfs"
    if managed:
        keys.update(["mount", "minFreeGi"])
        if "firewall" in config:
            keys.add("firewall")
            require(config["firewall"] in ("ufw", "external"), "Unknown firewall manager")
        if "uuid" in config or "filesystem" in config:
            keys.update(["uuid", "filesystem"])
            require(
                config.get("filesystem") in ("ext4", "xfs", "btrfs")
                and re.fullmatch("[0-9a-fA-F-]+", str(config.get("uuid", ""))),
                "Invalid disk identity",
            )
    if not managed and "sourceMount" in config:
        keys.add("sourceMount")
        mount = config["sourceMount"]
        require(
            isinstance(mount, dict)
            and set(mount) == {"path", "target", "source"}
            and all(isinstance(v, str) for v in mount.values())
            and re.fullmatch(r"(/[a-zA-Z0-9_-]+)+", mount["path"])
            and mount["path"].startswith(mount["target"] + "/")
            and re.fullmatch(r"(/[a-zA-Z0-9_-]+)+", mount["target"]),
            "Invalid NAS mount",
        )
        host, _, export = mount["source"].partition(":")
        require(
            host.lower() == config.get("server")
            and export.startswith("/")
            and export.rstrip("/") + mount["path"][len(mount["target"]) :] == config.get("rootPath"),
            "NAS source does not match the selected path",
        )
    if not managed and "exports" in config:
        keys.add("exports")
    require(
        set(config) == keys and config["backend"] in ("managed-nfs", "external-nfs"),
        "Check NFS backend and fields",
    )
    server = config["server"]
    require(
        isinstance(server, str)
        and len(server) <= 253
        and all(re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", part) for part in server.split(".")),
        "Expected NFS server IPv4 or DNS name",
    )
    if managed or server.split(".")[-1].isdigit():
        ip = ipaddress.IPv4Address(server)
        require(
            not (ip.is_loopback or ip.is_multicast or ip.is_unspecified or ip.is_link_local),
            "Use an NFS address reachable from each node",
        )
    root = config["rootPath"]
    require(
        isinstance(root, str) and re.fullmatch(r"(/[a-zA-Z0-9_-]+)+", root),
        "Use an absolute, non-root, normalized NFS base path",
    )
    if managed:
        mount = config["mount"]
        require(
            mount == "/"
            or (
                isinstance(mount, str)
                and re.fullmatch(r"(/[a-zA-Z0-9_-]+)+", mount)
                and (root == mount or root.startswith(mount + "/"))
            ),
            "Expected mount must contain the storage root",
        )
    for key in keys & {"projectGi", "sharedGi", "minFreeGi"}:
        require(type(config[key]) is int and config[key] > 0, f"Expected positive integer {key}")
    projects = config["projects"]
    require(
        isinstance(projects, list)
        and all(
            isinstance(name, str) and re.fullmatch(r"project-[a-z0-9](?:[a-z0-9-]{0,40}[a-z0-9])?", name)
            for name in projects
        )
        and len(set(projects)) == len(projects),
        "Check NFS project IDs",
    )
    if "exports" in config:
        exports = config["exports"]
        require(
            isinstance(exports, dict)
            and {"workspaces", "shared", *projects} <= set(exports)
            and all(
                isinstance(k, str) and re.fullmatch(r"project-[a-z0-9](?:[a-z0-9-]{0,40}[a-z0-9])?", k)
                for k in set(exports) - {"workspaces", "shared"}
            ),
            "Provide all external workspace, shared and project exports",
        )
        for path in exports.values():
            require(
                isinstance(path, str) and re.fullmatch(r"(/[a-zA-Z0-9_-]+)+", path),
                "Use normalized absolute export paths",
            )
        for key, path in exports.items():
            require(
                all(
                    not (path + "/").startswith(other + "/")
                    for name, other in exports.items()
                    if name != key
                ),
                "Overlapping NFS exports",
            )
    return config


def profile(cfg, cluster_id):
    cluster_id = cfg.get("storageId", cluster_id)
    exports = cfg.get("exports", {})
    result = dict(
        server=cfg["server"],
        shared=exports.get("shared", cfg["rootPath"] + "/" + cluster_id + "/shared"),
        projectGi=cfg["projectGi"],
        sharedGi=cfg["sharedGi"],
        cleanup="managed" if cfg["backend"] == "managed-nfs" else "manual",
    )
    if exports:
        result["exports"] = {k: v for k, v in exports.items() if k not in ("workspaces", "shared")}
    return result


def catalog_config(storage, nfs, projects):
    choices = classes(storage)
    if choices["workspace"] != "nfs-workspace":
        return choices, None
    return choices, nfs_config(nfs, projects)


def nfs_config(nfs, projects):
    config = yaml.safe_load(nfs or "")
    require(
        isinstance(config, dict) and config.get("projects") == "auto",
        "NFS workspace requires nfs.yaml with projects: auto",
    )
    config["projects"] = sorted(projects)
    return validate(config)


def project_profile(storage, nfs, projects):
    _, config = catalog_config(storage, nfs, projects)
    return profile(config, CLUSTER_ID) if config else None
