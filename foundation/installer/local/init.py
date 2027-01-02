"""Create an inventory or update adjacent settings without changing deployed resources."""
import argparse
import ipaddress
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
    args = settings.arguments(command, argv) if command in ("init", "configure", "plan") else None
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
    tls_path = cluster / "config/tls.yaml"

    if not creating and "# installer-tls: site" in output.read_text().splitlines()[:2] and not tls_path.is_file():
        sys.exit("Restore the site config/tls.yaml before continuing")

    admin_choice = args and (args.admin_cidr or args.no_admin_ip_restriction)

    new_site = creating and args.new_site
    if creating:
        if tls_path.is_symlink() or domain_path.is_symlink():
            raise ValueError("Expected regular site configuration files")
        if args.reuse_site and (not tls_path.is_file() or admin_choice or args.airflow
                                or (args.domain and args.domain != current)):
            raise ValueError("--reuse-site requires an existing unchanged site")
        if new_site and not (args.domain and admin_choice):
            raise ValueError("--new-site needs --domain and --admin-cidr or --no-admin-ip-restriction")
        if tls_path.exists():
            existing = yaml.safe_load(tls_path.read_text())
            print("Site", current, "TLS", existing["provider"], "Airflow", existing.get("airflow", False),
                  "admin IP restriction", existing.get("adminIPRestriction", True),
                  existing.get("adminCIDRs", []))
            if not (new_site or args.reuse_site):
                sys.exit("Select --reuse-site or --new-site in a dedicated GitOps copy")
            if args.reuse_site and not args.tls_provider:
                args.tls_provider = existing["provider"]
        if new_site:
            print("Review delivery.yaml, nfs.yaml, storage.yaml and workspace.yaml before installation.")

    def check_tls(values):
        provider = values["tls_provider"]
        if tls_path.exists() and not new_site:
            config = yaml.safe_load(tls_path.read_text())
            restricted = config.get("adminIPRestriction", True)
            networks = config.get("adminCIDRs", [])
            if type(restricted) is not bool or not isinstance(networks, list) or (not restricted and networks):
                raise ValueError("Review adminIPRestriction and adminCIDRs in config/tls.yaml")
            if args and command == "configure" and args.check and restricted:
                if not networks or any(not isinstance(n, str) or not ipaddress.ip_network(n).prefixlen for n in networks):
                    raise ValueError("Set trusted adminCIDRs in config/tls.yaml")
            if config["provider"] != provider:
                raise ValueError("TLS provider differs from config/tls.yaml. Review the site configuration first.")
        elif provider in ("acme", "external_issuer") and not (creating or admin_choice):
            raise ValueError("Missing GitOps config/tls.yaml")

    previous = yaml.safe_load(profile.read_text()) if profile.exists() else {}
    if not isinstance(previous, dict):
        sys.exit("Invalid settings file")
    if command in ("config", "plan", "doctor"):
        import diagnostics

        if not profile.exists():
            raise ValueError("Missing inventory settings. Prepare the site's settings profile first.")
        settings.validate(previous, current, target)
        if command == "config" and argv == ["show"]:
            images = yaml.safe_load((cluster / "config/delivery.yaml").read_text())["portalImages"]
            print(yaml.safe_dump(dict(cluster=cluster.name, domain=current, git_host=target[1],
                                      portal_images=images, **previous), sort_keys=False).rstrip())
            return
        if not tls_path.is_file():
            raise ValueError("Missing site config/tls.yaml")
        check_tls(previous)
        sys.path.insert(0, str(cluster / "scripts"))
        from tls.managed import load
        load()
        if command == "plan":
            diagnostics.plan(args, previous, current, target)
        elif command == "doctor":
            diagnostics.doctor(cluster, previous, os.getenv("PLATFORM_REMOTE") == "1")
        else:
            print("PASS site settings and TLS policy")
        return
    if command == "resolve":
        settings.validate(previous, current, target)
        check_tls(previous)
        print(previous["ingress_ip"] or "-")
        print(previous["installation_mode"])
        print(previous["tls_provider"])
        install_charts = tls_path.is_file() and previous["tls_provider"] in ("internal_ca", "acme")
        print(json.dumps({"foundation_platform": previous, "foundation_install_cert_manager": install_charts}))
        return
    interactive = args.interactive or (sys.stdin.isatty() and not argv)
    zone = args.domain or current
    if interactive and not args.domain and not (creating and args.reuse_site):
        zone = ask("Portal 기본 도메인 (GitOps domain.txt)", current)
    print(cluster.name, "도메인", zone)
    if zone != current:
        print(f"GitOps domain.txt 변경 예정  {current} → {zone}")
    provider, git, registry = target
    print(f"Git ({provider}): {git} / Portal Registry: {registry}")
    ip = os.getenv("PLATFORM_INGRESS_IP", "")

    def create_tls(values):
        if tls_path.exists() and not new_site:
            if admin_choice:
                raise ValueError("Edit adminIPRestriction and adminCIDRs in the existing config/tls.yaml")
            return
        if not creating and not admin_choice and not interactive:
            return
        provider = values["tls_provider"]
        networks = args.admin_cidr or []
        restricted = not args.no_admin_ip_restriction
        if interactive and not admin_choice:
            choice = input("관리자 IP 제한 (관리망 CIDR 쉼표 구분 / off 제한 해제 / 빈칸은 배포 전 설정): ").strip()
            restricted = choice.lower() != "off"
            if restricted:
                networks = choice.split(",")
        networks = [ipaddress.ip_network(str(n).strip()) for n in networks if str(n).strip()]
        if any(not n.prefixlen for n in networks):
            sys.exit("Do not expose administration to all networks")
        config = {"provider": provider, "adminCIDRs": list(map(str, networks))}
        if not restricted:
            config["adminIPRestriction"] = False
            print("관리자 IP 제한 해제. 관리 화면의 로그인과 외부 접근 경로를 점검하세요.")
        if provider == "internal_ca":
            config.update(rootDays=3650, intermediateDays=1825, durationDays=90, renewBeforeDays=30)
        if provider == "external_issuer":
            config["clusterIssuer"] = ""
        if provider == "acme":
            config.update(server="", email="", dns01={})
        if creating and args.airflow:
            config["airflow"] = True
        if new_site and tls_path.exists():
            settings.save(tls_path, config)
        else:
            with tls_path.open("x") as stream:
                yaml.safe_dump(config, stream, sort_keys=False)
        print("설치 전 관리망과 발급자 설정을 검토하고 render_delivery.py를 실행하세요.", tls_path)

    def save_settings(values):
        if not creating:
            create_tls(values)
        if zone != current:
            if domain_path.is_symlink() or domain_path.read_text().strip() != current:
                raise ValueError("Review config/domain.txt before changing it")
            domain_path.write_text(zone + "\n")
            print("Saved", domain_path)
            print("GitOps에서 실행 후 변경 내역을 검토하세요.")
            print(f"python3 clusters/{cluster.name}/scripts/render_delivery.py")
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
        check_tls(values)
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
    check_tls(values)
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
    create_tls(values)
    with output.open("x") as stream:
        stream.write(f"# installer-gitops: {gitops}\n")
        if tls_path.exists():
            stream.write("# installer-tls: site\n")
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
    except (EOFError, ImportError, OSError, ValueError, argparse.ArgumentTypeError) as error:
        sys.exit(f"settings failed: {error}")
