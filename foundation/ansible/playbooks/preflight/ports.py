#!/usr/bin/env python3
"""Read-only check for K3s default TCP ports on a new Linux node."""
import pathlib
import re
import subprocess
import sys

PORTS = (80, 443, 6443)


def read(*command):
    return subprocess.check_output(command, universal_newlines=True, timeout=15)


def published(rows):
    for row in rows.splitlines():
        # Bare "80/tcp" is an exposed container port, not a host binding.
        for match in re.finditer(r":(\d+)(?:-(\d+))?->[^, ]+/tcp", row):
            first, last = match.groups()
            for port in PORTS:
                if int(first) <= port <= int(last or first):
                    yield "Docker {} publishes TCP {}".format(row.split()[0], port)


def check():
    conflicts = []
    for port in PORTS:
        if read("ss", "-H", "-ltn", "sport = :{}".format(port)).strip():
            conflicts.append("TCP {} has a listener".format(port))
    if pathlib.Path("/var/run/docker.sock").exists():
        if read("systemctl", "is-active", "docker.service").strip() != "active":
            raise RuntimeError("Check local Docker service before installing K3s")
        rows = read("docker", "--host", "unix:///var/run/docker.sock",
                    "ps", "--format", "{{.Names}} {{.Ports}}")
        conflicts.extend(published(rows))
    if conflicts:
        raise RuntimeError("; ".join(conflicts))
    print("No TCP listener or Docker publication detected on 80, 443, 6443")


if __name__ == "__main__":
    try:
        check()
    except (OSError, RuntimeError, subprocess.SubprocessError) as error:
        sys.exit("Port preflight failed: {}".format(error))
