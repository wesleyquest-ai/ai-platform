"""Create an inventory or update adjacent settings without changing deployed resources."""
import argparse
import json
import os
from pathlib import Path
import re
import sys

import yaml

import settings


def ask(label, default=""):
    return input(f"{label} [{default}]: ").strip() or default


def main():
    api, command, *argv = sys.argv[1:]
    args = settings.arguments(command, argv) if command != "resolve" else None
    output = Path(os.environ["PLATFORM_INVENTORY"]).expanduser()
    profile = Path(str(output) + ".settings.local.yaml")
    creating = command == "init"
    if creating and (output.exists() or profile.exists()):
        sys.exit(f"Existing inventory preserved: {output}. Use configure.")
    if not creating and not output.is_file():
        sys.exit(f"Missing inventory: {output}")
    root = os.environ["PLATFORM_GITOPS"]
    gitops = Path(ask("GitOps 경로", root) if creating else root).expanduser().resolve()
    if any(c in str(gitops) for c in "\r\n"):
        sys.exit("Invalid path")
    cluster = gitops / "clusters" / os.environ["PLATFORM_CLUSTER_ID"]
    if (cluster / "installer-api").read_text().strip() != api:
        sys.exit("Incompatible GitOps installer API")
    domain_path = cluster / "config/domain.txt"
    current = domain_path.read_text().strip()
    target = settings.delivery(cluster)
    previous = yaml.safe_load(profile.read_text()) if profile.exists() else {}
    if not isinstance(previous, dict):
        sys.exit("Invalid settings file")
    if command == "resolve":
        settings.validate(previous, current, target)
        print(previous["ingress_ip"] or "-")
        print(previous["installation_mode"])
        print(previous["tls_provider"])
        print(json.dumps({"foundation_platform": previous}))
        return
    interactive = args.interactive or (sys.stdin.isatty() and not argv)
    zone = args.domain or (ask("Portal 기본 도메인 (GitOps domain.txt)", current) if interactive else current)
    print(cluster.name, "도메인", zone)
    if zone != current:
        print(f"GitOps domain.txt 변경 예정  {current} → {zone}")
    provider, git, registry = target
    print(f"Git ({provider}): {git} / Portal Registry: {registry}")
    ip = os.getenv("PLATFORM_INGRESS_IP", "")

    def save_settings(values):
        if zone != current:
            if domain_path.is_symlink() or domain_path.read_text().strip() != current:
                raise ValueError("Review config/domain.txt before changing it")
            domain_path.write_text(zone + "\n")
            print("Saved", domain_path)
            print("GitOps에서 실행 후 변경 내역을 검토하세요.")
            print(f"python3 clusters/{cluster.name}/scripts/render-delivery.py")
        settings.save(profile, values)

    if not creating:
        if args.check and len(argv) == 1 and not profile.exists():
            sys.exit("Run configure first")
        if not args.check and not interactive and not argv:
            sys.exit("Use configure --check or specify settings")
        values = settings.choose(args, previous, target, ip, interactive)
        if args.check and len(argv) == 1:
            values = previous
        settings.validate(values, zone, target)
        settings.describe(values)
        if not args.check:
            save_settings(values)
            print("Saved", profile)
        else:
            print("PASS settings")
        return
    node = ask("첫 노드 이름", f"{cluster.name}-node-01")
    if not re.fullmatch(r"[a-z][a-z0-9-]{0,61}[a-z0-9]|[a-z]", node):
        sys.exit("Use a lowercase node name, up to 63 letters, digits or hyphens")
    if not interactive and not argv:
        ip = ask("Ingress IPv4 (DNS 사용 시 빈칸)", ip)
    values = settings.choose(args, previous, target, ip, interactive)
    settings.validate(values, zone, target)
    example = Path(__file__).resolve().parents[2] / "inventories/main/hosts.example.yaml"
    inventory = yaml.safe_load(example.read_text())
    inventory["all"]["vars"].pop("k3s_server_host", None)
    groups = inventory["all"]["children"]
    groups.pop("k3s_agents", None)
    groups["k3s_servers"]["hosts"] = {node: {
        "ansible_connection": "local",
        "ansible_python_interpreter": "{{ ansible_playbook_python }}",
    }}
    # Retain the GitOps pointer. The mutable IP belongs to the adjacent settings file.
    output.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with output.open("x") as stream:
        stream.write(f"# installer-gitops: {gitops}\n")
        yaml.safe_dump(inventory, stream, sort_keys=False)
    save_settings(values)
    print("Created", output, profile)
    settings.describe(values)
    print("Next: ./platform-installer preflight --check")


if __name__ == "__main__":
    try:
        main()
    except (KeyError, TypeError, AttributeError, yaml.YAMLError):
        sys.exit("Review the local settings file and config/delivery.yaml")
    except (EOFError, OSError, ValueError, argparse.ArgumentTypeError) as error:
        sys.exit(f"settings failed: {error}")
