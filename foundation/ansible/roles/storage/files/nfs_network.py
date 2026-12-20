"""Inspect NFS routes and enforce an opt-in, destination-specific UFW prefix."""
import ipaddress
import json
import os
from pathlib import Path
import re
import shutil
import socket
import subprocess
import sys

TAG = "ai-platform-nfs"
DROP = Path("/etc/systemd/system/nfs-server.service.d/90-ai-platform.conf")


def require(value, reason):
    if not value:
        raise ValueError(reason)


def output(*args):
    return subprocess.check_output(args, universal_newlines=True, timeout=15,
                                   env=dict(os.environ, LC_ALL="C")).strip()


def route(cfg, node):
    host = cfg["server"]
    if cfg["backend"] == "external-nfs":
        with socket.create_connection((host, 2049), timeout=5) as sock:
            print("TCP 2049 reachable from", sock.getsockname()[0], "to", host)
        return
    parts = output("ip", "-4", "route", "get", host).split()
    require("src" in parts and parts[parts.index("src") + 1] == cfg["node_sources"][node],
            "Unexpected NFS client source for " + node + ". Review routes and node addresses.")
    print(node, "NFS route", " ".join(parts[:10]))


def policy(cfg):
    server = str(ipaddress.IPv4Address(cfg["server"]))
    peers = sorted(set(cfg["clients"]) - {server})
    require(all(not ipaddress.ip_address(ip).is_global for ip in peers),
            "Use a private node network for automatic NFS peer access")
    return [(server, "ALLOW", ip) for ip in peers] + [(server, "DENY", "Anywhere")]


def rules():
    require(shutil.which("ufw"), "UFW not installed. Review TCP 2049 policy manually")
    status = output("ufw", "status")
    require(status.startswith("Status: active"), "UFW inactive. No firewall changes made")
    lines = [line for line in status.splitlines() if re.search(r"\b(ALLOW|DENY|REJECT|LIMIT)\b", line)]
    return lines


def matches(line, entry):
    server, action, addr = entry
    text = " ".join(line.split("#")[0].split())
    text = text.replace("ALLOW IN ", "ALLOW ").replace("DENY IN ", "DENY ")
    return text == "{} 2049/tcp {} {}".format(server, action, addr)


def firewall(cfg, apply):
    if cfg.get("firewall") == "external":
        require(not apply, "External firewall is administrator-managed")
        print("WARN external firewall. Verify node-only TCP 2049 access independently.")
        return
    expected = policy(cfg)
    lines = rules()
    allowed = lines[:len(expected)-1]
    if (len(lines) >= len(expected) and matches(lines[len(expected)-1], expected[-1])
            and all(any(matches(line, entry) for line in allowed) for entry in expected[:-1])):
        print("UFW TCP 2049 prefix matches node list")
        return
    require(apply, "Check UFW ordering for TCP 2049 or run storage --configure-firewall")
    # Only prepend missing peers to an intact policy. Never remove or reorder operator rules.
    owned = [line for line in lines if line.split("#")[-1].strip() == TAG]
    require((not owned or matches(owned[-1], expected[-1])) and lines[:len(owned)] == owned and
            all(any(matches(line, e) for e in expected) for line in owned),
            "Review stale or shadowed ai-platform-nfs rules in ufw status numbered")
    missing = [e for e in expected if not any(matches(line, e) for line in owned)]
    require(not any(matches(line, e) for line in lines[len(owned):] for e in missing),
            "Existing equivalent rule, review UFW order manually")
    for server, action, addr in reversed(missing):
        output("ufw", "insert", "1", action.lower(), "in", "proto", "tcp", "from",
               "any" if addr == "Anywhere" else addr, "to", server, "port", "2049", "comment", TAG)
        print("Added", action, addr, "to", server, "TCP 2049")
    firewall(cfg, False)


def inspect(cfg):
    managed = Path("/etc/exports.d/ai-platform-" + cfg["cluster"] + ".exports")
    for path in [Path("/etc/exports")] + list(Path("/etc/exports.d").glob("*.exports")):
        if path.exists() and any(line.split("#")[0].strip() for line in path.read_text().splitlines()):
            require(path == managed and path.read_text().startswith("# Managed by platform-installer for ")
                    and not path.is_symlink(), "Existing exports need review: " + str(path))
    for unit in ("nfs-server", "nfs-mountd"):
        directory = DROP.parent.parent / (unit + ".service.d")
        require(not directory.is_symlink(), "Review linked unit directory")
        for path in directory.glob("*.conf"):
            require(path.name == DROP.name and not path.is_symlink() and
                    path.read_text().startswith("# Managed by platform-installer\n"),
                    "Existing systemd override needs review: " + str(path))
    listening = output("ss", "-H", "-lntu", "sport", "=", ":2049")
    if listening:
        require(DROP.exists(), "Existing NFS listener on 2049")
        require(shutil.which("exportfs"), "Cannot verify active exports")
    active = []
    if shutil.which("exportfs"):
        root = Path(cfg["rootPath"]) / cfg["cluster"]
        active = output("exportfs", "-s").splitlines()
        for line in active:
            if line.strip():
                share = Path(line.split()[0])
                require(managed.exists() and (share in (root / "shared", root / "workspaces")
                        or (share.parent == root / "projects" and share.name.startswith("project-"))),
                        "Existing runtime export needs review: " + str(share))
    if listening:
        unpublished = not active and not managed.exists() and not managed.is_symlink()
        verify(cfg, unpublished=unpublished)
    if shutil.which("rpcinfo"):
        table = output("rpcinfo", "-p", "localhost") if output("ss", "-H", "-lntu", "sport", "=", ":111") else ""
        if any(row.split() and row.split()[0].isdigit() and row.split()[0] != "100000"
               for row in table.splitlines()):
            print("WARN additional RPC registrations. Review rpcinfo -p. Port 111 is unchanged.")
    if cfg["mount"] == "/":
        print("WARN shared root disk. The free space check is not a filesystem quota.")


def verify(cfg, unpublished=False):
    versions = Path("/proc/fs/nfsd/versions").read_text().split()
    sockets = output("ss", "-H", "-lntu", "sport", "=", ":2049").splitlines()
    require(sockets and all(row.split()[0] == "tcp" and row.split()[4] == cfg["server"] + ":2049"
                            for row in sockets), "Unexpected NFS listeners: " + str(sockets))
    # Linux omits +4.0 when it is enabled. Only an unpublished first install
    # with the exact platform override can be restarted to repair this.
    if unpublished and {"+4", "+4.1", "-3"} <= set(versions) and not {"-4.0", "+2", "+3"}.intersection(versions):
        command = "ExecStart=/usr/sbin/rpc.nfsd -H " + cfg["server"] + " -N 2 -N 3 -N 4.0 -V 4.1 --no-udp"
        require(command in DROP.read_text().splitlines(), "Review NFS service ownership before restart")
        print("RESTART_UNPUBLISHED_NFS")
        return
    require("+4.1" in versions and "-4.0" in versions and not {"+2", "+3", "+4.0"}.intersection(versions),
            "Review active NFS versions: " + " ".join(versions))
    print("NFS server", cfg["server"], " ".join(versions))


if __name__ == "__main__":
    config, action = json.loads(sys.argv[1]), sys.argv[2]
    if action == "route":
        route(config, sys.argv[3])
    elif action == "verify":
        verify(config)
    else:
        require(action in ("check", "configure", "install"), "Invalid network action")
        inspect(config)
        try:
            firewall(config, action == "configure")
        except ValueError as exc:
            if action != "check":
                raise
            print("WARN installation blocked until policy matches:", exc)
