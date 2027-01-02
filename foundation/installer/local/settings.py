"""Local installation choices. Delivery URLs stay in the selected GitOps checkout."""
import argparse
import ipaddress
from pathlib import Path
import re
import tempfile
from urllib.parse import urlsplit

import yaml

from dns_records import domain

OPTIONS = {
    "access_mode": ("internal", "external"),
    "installation_mode": ("online", "offline"),
    "dns_mode": ("public", "private", "hosts"),
    "git_provider": ("github", "gitlab"),
    "registry_provider": ("ghcr", "gitlab", "private"),
    "tls_provider": ("internal_ca", "existing", "acme", "external_issuer"),
}


def arguments(command, argv):
    parser = argparse.ArgumentParser(prog="platform-installer " + command, allow_abbrev=False)
    if command == "init":
        site = parser.add_mutually_exclusive_group()
        site.add_argument("--reuse-site", action="store_true", help="keep this site's domain and TLS policy")
        site.add_argument("--new-site", action="store_true",
                          help="initialize domain and TLS policy in a dedicated GitOps copy")
        parser.add_argument("--airflow", action="store_true", help="include Airflow certificates on a new site")
    if command == "configure":
        parser.add_argument("--check", action="store_true", help="validate without writing")
    admin = parser.add_mutually_exclusive_group()
    admin.add_argument("--admin-cidr", action="append", type=ipaddress.ip_network,
                       help="allow this management network (repeatable)")
    admin.add_argument("--no-admin-ip-restriction", action="store_true",
                       help="explicitly disable the Traefik admin IP allowlist, keeping authentication")
    parser.add_argument("--domain", type=domain, help="set the Portal hostname in the site GitOps config/domain.txt")
    parser.add_argument("--interactive", action="store_true")
    for key, choices in OPTIONS.items():
        parser.add_argument("--" + key.replace("_", "-"), choices=choices)
    parser.add_argument("--ingress-ip", type=ipaddress.IPv4Address)
    return parser.parse_args(argv)


def delivery(cluster):
    cfg = yaml.safe_load((cluster / "config/delivery.yaml").read_text())
    url = urlsplit(cfg["origin"])
    registry = cfg["portalImages"].split("/")[0]
    pattern = Path(__file__).with_name("registry.ere").read_text().strip()
    if (cfg["provider"] not in OPTIONS["git_provider"] or not url.hostname
            or not re.fullmatch(r"https://[A-Za-z0-9.-]+(:[0-9]+)?", cfg["origin"])
            or url.port == 0 or not re.fullmatch(pattern, cfg["portalImages"])
            or (cfg["provider"] == "github" and cfg["origin"] != "https://github.com")):
        raise ValueError("Review config/delivery.yaml")
    return cfg["provider"], url.hostname, registry


def validate(values, zone, target):
    if set(values) != set(OPTIONS) | {"ingress_ip"}:
        raise ValueError("Unexpected or missing installation settings")
    for key, choices in OPTIONS.items():
        if values[key] not in choices:
            raise ValueError(f"Invalid {key}, choose from {choices}")
    provider, git, registry = target
    zone = domain(zone)
    if len("ws." + zone) > 210:
        raise ValueError("Workspace domain too long")
    if values["git_provider"] != provider:
        raise ValueError("Git provider differs from config/delivery.yaml. Set provider, origin and repository in the site GitOps checkout first.")
    if ((values["registry_provider"] == "ghcr") != (registry == "ghcr.io")
            or (registry == "registry.gitlab.com" and values["registry_provider"] != "gitlab")):
        raise ValueError("Registry differs from config/delivery.yaml portalImages. Set the site image path first.")
    if values["dns_mode"] == "hosts":
        if not isinstance(values["ingress_ip"], str) or not values["ingress_ip"]:
            raise ValueError("hosts requires --ingress-ip")
        ipaddress.IPv4Address(values["ingress_ip"])
    elif values["ingress_ip"] is not None:
        raise ValueError("Only hosts saves an Ingress override. Use PLATFORM_INGRESS_IP for a temporary override.")
    if values["installation_mode"] == "offline":
        if (provider == "github" or git == "gitlab.com" or registry.split(":")[0] in ("ghcr.io", "registry.gitlab.com")
                or values["dns_mode"] == "public" or values["tls_provider"] == "acme"):
            raise ValueError("offline requires local GitLab, a local registry, private DNS or hosts, and internal_ca, external_issuer or existing TLS")
    if values["dns_mode"] == "public" or values["tls_provider"] == "acme":
        if zone.split(".")[-1] in ("internal", "local", "invalid", "test", "localhost", "example", "home", "lan"):
            raise ValueError("Public DNS and ACME require a registered domain in config/domain.txt")


def choose(args, previous, target, ip, interactive):
    provider, _, registry = target
    defaults = dict(access_mode="internal", installation_mode="online",
                    dns_mode="hosts" if ip else "private", git_provider=provider,
                    registry_provider="ghcr" if registry == "ghcr.io" else
                    "gitlab" if registry == "registry.gitlab.com" else "private",
                    tls_provider="internal_ca")
    defaults.update(previous)
    if args.ingress_ip and not args.dns_mode:
        defaults["dns_mode"] = "hosts"
    result = {}
    for key, choices in OPTIONS.items():
        value = getattr(args, key)
        if interactive and not value:
            value = input(f"{key} ({' / '.join(choices)}) [{defaults[key]}]: ").strip()
        result[key] = value or defaults[key]
    if args.ingress_ip and result["dns_mode"] != "hosts":
        raise ValueError("--ingress-ip requires --dns-mode hosts")
    result["ingress_ip"] = None
    if result["dns_mode"] == "hosts":
        address = previous.get("ingress_ip") or ip
        if interactive and not args.ingress_ip:
            address = input(f"Ingress IPv4 [{address}]: ").strip() or address
        result["ingress_ip"] = str(args.ingress_ip or address or "")
    return result


def save(path, values):
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as stream:
        tmp = Path(stream.name)
        try:
            yaml.safe_dump(values, stream, sort_keys=False)
            stream.close()
            tmp.replace(path)
        finally:
            tmp.unlink(missing_ok=True)


def describe(values):
    print(yaml.safe_dump(values, sort_keys=False).rstrip())
    if values["dns_mode"] == "hosts":
        print("PC hosts 등록 목록 확인: ./platform-installer dns --hosts")
    else:
        print("DNS 등록 목록 확인: ./platform-installer dns --plan")
    if values["access_mode"] == "external":
        print("외부 접속 전 관리 서비스와 노드 포트의 외부 접근 제한을 확인하세요.")
    else:
        print("내부망에서만 접근하도록 네트워크 경계를 확인하세요. 설치기는 방화벽을 변경하지 않습니다.")
    if values["installation_mode"] == "offline":
        print("폐쇄망에서는 K3s 설치 파일과 이미지, Helm 차트와 실행 도구를 미리 준비하세요.")
    if values["tls_provider"] in ("acme", "external_issuer"):
        print("GitOps config/tls.yaml에서 발급자와 신뢰 CA를 확인하세요.")
    elif values["tls_provider"] != "internal_ca":
        print("외부 TLS 인증서와 발급 CA를 별도로 준비하세요. 자체 CA 발급을 실행하지 않습니다.")
