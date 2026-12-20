"""Validate the managed export boundary before creating any directories."""
import json
import os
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
    while not existing.exists():
        ensure(existing != existing.parent, "Cannot inspect filesystem")
        existing = existing.parent
    result = subprocess.check_output(
        ["findmnt", "-J", "-T", str(existing), "-o", "TARGET,FSTYPE,OPTIONS,UUID"], universal_newlines=True)
    mount = json.loads(result)["filesystems"][0]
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
    ensure(all(info[k] == cfg[k] for k in ("mount", "filesystem", "uuid") if k in cfg),
           "Storage mount, filesystem or UUID changed")
    ensure(info["availableGi"] >= cfg["minFreeGi"], "Insufficient free space")


def layout(cfg, apply=False):
    root = Path(cfg["rootPath"])
    base = root / cfg["cluster"]
    ensure(root.is_absolute() and root != Path("/") and ".." not in root.parts, "Unsafe root")
    check_mount(root, cfg)
    directories = {}
    for path in list(reversed(root.parents)) + [root, base, base / "projects", base / "shared"]:
        directories[path] = (0, 0o755)
    for name in ("datasets", "models", "tools", "examples"):
        directories[base / "shared" / name] = (0, 0o755)
    # Only the CSI controller needs to create directories under workspaces.
    directories[base / "workspaces"] = (1000, 0o700)
    for name in cfg["projects"]:
        directories[base / "projects" / name] = (1000, 0o700)
    marker = base / ".platform-nfs.json"
    saved = {}
    for path, (uid, mode) in directories.items():
        if not os.path.lexists(str(path)):
            continue
        info = path.lstat()
        ensure(stat.S_ISDIR(info.st_mode) and info.st_uid == uid and not info.st_mode & 0o022,
               "Review link, ownership or permissions: " + str(path))
        if path == base:
            ensure(not marker.is_symlink() and marker.is_file() and marker.stat().st_uid == 0,
                   "Refusing to adopt an existing cluster directory: " + str(base))
            saved = json.loads(marker.read_text())
        if base in path.parents:
            ensure(not os.path.ismount(str(path)), "Unexpected nested mount: " + str(path))
        if path.parent == base / "projects":
            ensure(saved.get(path.name) == cfg["uids"][path.name], "Review retained " + str(path))
    # Keep retired namespace identities even after their exports disappear.
    for project, uid in cfg["uids"].items():
        ensure(saved.get(project, uid) == uid, "Project identity changed: " + project)
    updated = dict(saved, **cfg["uids"])
    missing = [p for p in directories if not p.exists()]
    if not apply:
        print("Validated", base, "new directories", len(missing))
        return
    for path in missing:
        uid, mode = directories[path]
        path.mkdir(mode=mode)
        os.chmod(str(path), mode)
        if uid:
            os.chown(str(path), uid, uid)
    if saved != updated or not marker.exists():
        with marker.open("w") as stream:
            json.dump(updated, stream, sort_keys=True)
    print("changed" if missing or updated != saved else "unchanged")


if __name__ == "__main__":
    if sys.argv[2] == "discover":
        print(json.dumps(discover(Path(sys.argv[1]))))
    else:
        layout(json.loads(sys.argv[1]), sys.argv[2] == "apply")
