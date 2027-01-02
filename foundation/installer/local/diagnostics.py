"""Read-only checks for the selected inventory and the matching GitOps checkout."""
import hashlib
import os
import shutil
import subprocess
import sys
from pathlib import Path

import yaml

import settings


def plan(args, saved, zone, target):
    if args.interactive or args.admin_cidr or args.no_admin_ip_restriction:
        raise ValueError("Plan supports non-interactive site options only. Review admin policy in tls.yaml.")
    proposed = settings.choose(args, saved, target, "", False)
    settings.validate(proposed, args.domain or zone, target)
    changes = []
    for key, value in dict(proposed, domain=args.domain or zone).items():
        old = zone if key == "domain" else saved[key]
        if value != old:
            changes.append(key)
            print(f"{key}: {old} -> {value}")
    if not changes:
        print("No settings changes")
    if {"domain", "dns_mode", "ingress_ip", "tls_provider"} & set(changes):
        print("Review DNS/hosts, TLS, login redirects and delivery rendering")
    if "installation_mode" in changes:
        print("Review node packages and staged charts before preflight")
    if "access_mode" in changes:
        print("Review ingress exposure and administrator access")
    if "registry_provider" in changes:
        print("Review CI publishing and pull credentials")
    print("Read-only settings plan. No cluster comparison or changes.")


def doctor(cluster, values, remote):
    root = cluster.parents[1]
    errors = []

    def require(path, digest=None):
        if not path.is_file() or not path.stat().st_size:
            errors.append(f"Missing {path}")
        elif digest and hashlib.sha256(path.read_bytes()).hexdigest() != digest:
            errors.append(f"Checksum mismatch for {path}")

    for tool in ("git", "helm", "kubectl", "openssl"):
        if not shutil.which(tool):
            errors.append(f"Missing {tool}")
    if not (shutil.which("ansible-playbook") and shutil.which("ansible-inventory")):
        if remote or not shutil.which("uv"):
            errors.append("Missing Ansible tools or uv")
        else:
            print("Ansible via uv. Check the package cache during preflight.")
    check = cluster / "scripts/render_delivery.py"
    require(check)
    if check.is_file():
        try:
            result = subprocess.run([sys.executable, "-B", str(check), "--check"], cwd=root,
                                    env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"},
                                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=90)
            if result.returncode:
                errors.append("Delivery check failed. Run scripts/render_delivery.py --check in the site checkout.")
        except subprocess.TimeoutExpired:
            errors.append("Delivery check timed out after 90 seconds")
    if values["installation_mode"] == "offline":
        argo = root / "bootstrap/argocd"
        version = yaml.safe_load((argo / "Chart.lock").read_text())["dependencies"][0]["version"]
        require(argo / "charts" / f"argo-cd-{version}.tgz")
        if values["tls_provider"] == "internal_ca":
            for line in (root / "bootstrap/cert-manager/charts.sha256").read_text().splitlines():
                digest, name = line.split()
                require(Path("/usr/local/lib/k3s/cert-manager") / name, digest)
        if (cluster / "config/nfs.yaml").exists():
            print("If installing the NFS driver, stage platform/storage/nfs/csi-driver-nfs-4.13.6.tgz")
        print("Check staged K3s files on each node with preflight")
    if errors:
        raise SystemExit("\n".join(errors))
    print("PASS installer tools and delivery settings. Run preflight for node checks.")
