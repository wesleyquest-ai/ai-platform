"""Plan manual DNS registration and check actual DNS without hosts overrides."""
import argparse
from ipaddress import IPv4Address
from pathlib import Path
import os
import re
import sys
import secrets


def domain(value):
    labels = value.split(".")
    if (len(labels) < 2 or labels[-1].isdigit() or len(value) > 242
            or any(not re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", label)
                   for label in labels)):
        raise argparse.ArgumentTypeError("Invalid DNS domain")
    return value


def check(names, expected):
    import dns.exception
    import dns.resolver

    failed = False
    for name in names:
        host = name.replace("*", "probe-" + secrets.token_hex(4))
        try:
            answers = dns.resolver.resolve(host + ".", "A", lifetime=5)
            addresses = {record.address for record in answers}
            ok = addresses == {expected}
            detail = ", ".join(sorted(addresses))
        except dns.exception.DNSException as error:
            ok = False
            detail = str(error)
        print("PASS" if ok else "FAIL", host, detail)
        failed |= not ok
    return int(failed)


def main():
    parser = argparse.ArgumentParser(allow_abbrev=False)
    parser.add_argument("cluster", type=Path)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--plan", action="store_true")
    action.add_argument("--check", action="store_true")
    action.add_argument("--hosts", action="store_true", help="print PC hosts entries only")
    parser.add_argument("--admin", action="store_true", help="include management names on trusted networks")
    parser.add_argument("--host", action="append", default=[], type=domain,
                        help="existing workspace or app hostname for --hosts (repeatable)")
    parser.add_argument("--domain", type=domain)
    parser.add_argument("--ip", type=IPv4Address)
    parser.add_argument("--airflow", action="store_true")
    args = parser.parse_args()
    if args.host and not args.hosts:
        parser.error("--host requires --hosts")
    if args.check and not args.ip:
        parser.error("--check requires --ip with the expected DNS IPv4 address")
    configured = (args.cluster / "config/domain.txt").read_text().strip()
    try:
        zone = args.domain or domain(configured)
    except argparse.ArgumentTypeError as error:
        parser.error(str(error))
    if zone != configured:
        print(f"후보 도메인 {zone} (GitOps 설정 {configured} 유지)", file=sys.stderr)
    workspace = "ws." + zone
    names = [zone, "auth." + zone]
    if args.airflow:
        names.extend(["airflow." + zone, "airflow.dev." + zone])
    if args.admin:
        names.extend(f"{label}.{zone}" for label in ("argocd", "grafana", "auth-admin"))
    suffixes = [workspace, "apps." + zone, "dev.apps." + zone]
    if args.hosts:
        try:
            address = args.ip or IPv4Address(os.getenv("PLATFORM_INGRESS_IP", ""))
        except ValueError:
            parser.error("--hosts requires --ip or a configured Ingress IPv4")
        for host in args.host:
            label, _, suffix = host.partition(".")
            if suffix == workspace and label.startswith("ws-"):
                parser.error("Use <uuid>.ws.<domain> without the ws- prefix")
            if suffix not in suffixes:
                parser.error(f"Expected a workspace or app hostname in {zone}")
        for name in dict.fromkeys(names + args.host):
            print(address, name)
        return 0
    wildcards = ["*." + suffix for suffix in (zone, "dev." + zone, *suffixes)]
    if args.check:
        print("Expected A:", args.ip)
        return check(names + wildcards, str(args.ip))
    print(f"{zone}. A {args.ip or '<Ingress IPv4>'}")
    for name in wildcards:
        print(f"{name}. CNAME {zone}.")
    print("Portal: https://" + zone)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
