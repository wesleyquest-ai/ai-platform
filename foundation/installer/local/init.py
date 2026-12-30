"""Create a private first-server inventory. Never change deployment manifests."""
import ipaddress
import os
from pathlib import Path
import re
import sys

import yaml


def ask(label, default=""):
    return input(f"{label} [{default}]: ").strip() or default


def main():
    output = Path(os.environ["PLATFORM_INVENTORY"]).expanduser()
    if output.exists():
        sys.exit(f"Existing inventory preserved: {output}")
    gitops = Path(ask("GitOps 경로", os.environ["PLATFORM_GITOPS"])).expanduser().resolve()
    if any(c in str(gitops) for c in "\r\n"):
        sys.exit("Invalid path")
    cluster = gitops / "clusters" / os.environ["PLATFORM_CLUSTER_ID"]
    if (cluster / "installer-api").read_text().strip() != sys.argv[1]:
        sys.exit("Incompatible GitOps installer API")
    print(cluster.name, "도메인", (cluster / "config/domain.txt").read_text().strip())
    node = ask("첫 노드 이름", f"{cluster.name}-node-01")
    if not re.fullmatch(r"[a-z][a-z0-9-]{0,61}[a-z0-9]|[a-z]", node):
        sys.exit("Use a lowercase node name, up to 63 letters, digits or hyphens")
    ip = ask("Ingress IPv4 (DNS 사용 시 빈칸)", os.getenv("PLATFORM_INGRESS_IP", ""))
    if ip:
        ipaddress.IPv4Address(ip)
    example = Path(__file__).resolve().parents[2] / "inventories/main/hosts.example.yaml"
    inventory = yaml.safe_load(example.read_text())
    inventory["all"]["vars"].pop("k3s_server_host", None)
    groups = inventory["all"]["children"]
    groups.pop("k3s_agents", None)
    groups["k3s_servers"]["hosts"] = {node: {
        "ansible_connection": "local",
        "ansible_python_interpreter": "{{ ansible_playbook_python }}",
    }}
    # Only read these two comment lines in the launcher. Never source a settings file.
    output.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with output.open("x") as stream:
        stream.write(f"# installer-gitops: {gitops}\n# installer-ip: {ip}\n")
        yaml.safe_dump(inventory, stream, sort_keys=False)
    print("Created", output)
    print("Next: ./platform-installer preflight --check")


if __name__ == "__main__":
    try:
        main()
    except (EOFError, OSError, ValueError) as error:
        sys.exit(f"init failed: {error}")
