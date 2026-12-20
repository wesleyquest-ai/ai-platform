"""Validate the managed export boundary before creating any directories."""
import json
import os
import re
import stat
import subprocess
import sys
from pathlib import Path


def ensure(ok, reason):
    if not ok:
        raise ValueError(reason)


def discover(root):
    existing = root
    ensure(root.is_absolute() and ".." not in root.parts, "Invalid storage root")
    for parent in list(reversed(root.parents)) + [root]:
        ensure(not parent.is_symlink(), "Refusing symbolic link: " + str(parent))
    while not existing.exists():
        ensure(existing != existing.parent, "Cannot inspect filesystem")
        existing = existing.parent
    ensure(existing.is_dir(), "Expected directory")
    result = subprocess.check_output(
        ["findmnt", "-J", "-T", str(existing), "-o", "TARGET,FSTYPE,OPTIONS,UUID,SOURCE"], universal_newlines=True)
    mount = json.loads(result)["filesystems"][0]
    ensure("rw" in mount["options"].split(","), "Read-only storage path")
    target = Path(mount["target"])
    ensure(target == root or target in root.parents, "Unrelated mount")
    fstab = Path("/etc/fstab")
    if fstab.exists():
        for line in fstab.read_text().splitlines():
            fields = line.split("#")[0].split()
            if len(fields) >= 2 and fields[1].startswith("/"):
                expected = Path(fields[1])
                if expected == root or expected in root.parents:
                    ensure(expected == target or expected in target.parents,
                           "Expected mount missing: " + str(expected))
    if mount["fstype"] in ("nfs", "nfs4"):
        server, sep, export = mount["source"].partition(":")
        ensure(sep and server and re.fullmatch(r"/|(/[a-zA-Z0-9_-]+)+/?", export),
               "Ambiguous NFS source, enter the NAS server and share directly")
        ensure(target != Path("/") and target != root, "Select a dedicated NAS subdirectory")
        return dict(server=server.lower(), rootPath=str(Path(export) / root.relative_to(target)),
                    sourceMount=dict(path=str(root), target=str(target), source=mount["source"]))
    ensure(mount["fstype"] in ("ext4", "xfs", "btrfs")
           and "rw" in mount["options"].split(","), "Check configured local mount and filesystem")
    fs = os.statvfs(str(existing))
    ensure(mount["target"] != "/" or root.parts[1:2] == ("srv",),
           "Expected a mounted disk. Use /srv for storage on the root filesystem")
    ensure(mount.get("uuid"), "Cannot identify filesystem UUID")
    return dict(mount=mount["target"], filesystem=mount["fstype"], uuid=mount["uuid"],
                availableGi=fs.f_bavail * fs.f_frsize // 1024**3)


def check_mount(root, cfg):
    info = discover(root)
    ensure(all(info.get(k) == cfg[k] for k in ("mount", "filesystem", "uuid") if k in cfg),
           "Storage mount, filesystem or UUID changed")
    ensure(info["availableGi"] >= cfg["minFreeGi"], "Insufficient free space")
    return info


def layout(cfg, apply=False):
    root = Path(cfg["rootPath"])
    base = root / cfg["cluster"]
    ensure(root.is_absolute() and root != Path("/") and ".." not in root.parts, "Unsafe root")
    info_mount = check_mount(root, cfg)
    directories = {}
    for path in list(reversed(root.parents)) + [root, base, base / "projects", base / "shared"]:
        directories[path] = (0, 0o755)
    for name in ("datasets", "models", "tools", "examples"):
        directories[base / "shared" / name] = (0, 0o755)
    # Only the CSI controller needs to create directories under workspaces.
    directories[base / "workspaces"] = (1000, 0o700)
    projects = base / "projects"
    directories[projects] = (1000, 0o700)
    upgrade = False
    marker = base / ".platform-nfs.json"
    saved = {}
    for path, (uid, mode) in directories.items():
        if not os.path.lexists(str(path)):
            continue
        info = path.lstat()
        if path == projects and info.st_uid == 0:
            ensure(stat.S_ISDIR(info.st_mode) and not saved and not any(path.iterdir())
                   and stat.S_IMODE(info.st_mode) == 0o755, "Review existing project data")
            upgrade = True
            uid = 0
        ensure(stat.S_ISDIR(info.st_mode) and info.st_uid == uid and not info.st_mode & 0o022,
               "Review link, ownership or permissions: " + str(path))
        if path == base:
            ensure(not marker.is_symlink() and marker.is_file() and marker.stat().st_uid == 0,
                   "Refusing to adopt an existing cluster directory: " + str(base))
            saved = json.loads(marker.read_text())
        if base in path.parents:
            ensure(not os.path.ismount(str(path)), "Unexpected nested mount: " + str(path))
    ensure(saved == {}, "Migrate retained project identities first")
    missing = [p for p in directories if not p.exists()]
    if not apply:
        print("Validated", base, "new directories", len(missing),
              "available GiB", info_mount["availableGi"], "minimum GiB", cfg["minFreeGi"])
        return
    for path in missing:
        uid, mode = directories[path]
        path.mkdir(mode=mode)
        os.chmod(str(path), mode)
        if uid:
            os.chown(str(path), uid, uid)
    if upgrade:
        ensure(not any(projects.iterdir()), "Project directory changed")
        os.chmod(str(projects), 0o700)
        os.chown(str(projects), 1000, 1000)
    if not marker.exists():
        marker.write_text("{}")
    print("changed" if missing or upgrade else "unchanged")


def check_source(cfg):
    info = discover(Path(cfg["sourceMount"]["path"]))
    ensure(all(info.get(key) == cfg[key] for key in ("sourceMount", "server", "rootPath")),
           "NAS mount missing or changed, refusing local fallback")


if __name__ == "__main__":
    if sys.argv[2] == "source":
        check_source(json.loads(sys.argv[1]))
    elif sys.argv[2] == "discover":
        print(json.dumps(discover(Path(sys.argv[1]))))
    else:
        layout(json.loads(sys.argv[1]), sys.argv[2] == "apply")
