"""Check external Git and OCI access before registering installer credentials."""
import base64
import getpass
import json
import os
from pathlib import Path
import re
import ssl
import stat
import subprocess
import sys
from urllib.error import HTTPError
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, HTTPSHandler, Request, build_opener

import yaml
import settings


def encode(text):
    return base64.b64encode(text.encode()).decode()


def config(root, site):
    cluster = root / "clusters" / site
    _, _, registry = settings.delivery(cluster)
    cfg = yaml.safe_load((cluster / "config/delivery.yaml").read_text())
    if not re.fullmatch(r"[\w-][\w.-]*(/[\w-][\w.-]*)+", cfg["repository"], re.ASCII):
        raise ValueError("Invalid GitOps repository")
    names = [cfg[k] for k in ("pullSecret", "writerSecret")]
    if names[0] == names[1] or not all(re.fullmatch(r"[a-z0-9][a-z0-9.-]*", n) for n in names):
        raise ValueError("Invalid or duplicate delivery Secret names")
    overlay = root / "apps/portal/overlays" / site / "kustomization.yaml"
    tags = {i["name"]: i["newTag"] for i in yaml.safe_load(overlay.read_text())["images"]}
    images = {}
    for component in ("portal-backend", "portal-frontend"):
        name = cfg["portalImages"] + "/" + component
        if not re.fullmatch(r"[\w][\w.-]{0,127}", str(tags.get(name, "")), re.ASCII):
            raise ValueError("Render matching Portal image names and tags before registration")
        images[name.split("/", 1)[1]] = str(tags[name])
    return cfg, registry, images


def credentials():
    keys = ("git_user", "git_token", "writer_token", "registry_user", "registry_token")
    path = os.getenv("PLATFORM_DELIVERY_CREDENTIALS")
    if path:
        with open(path, encoding="utf-8") as stream:
            info = os.fstat(stream.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
                raise ValueError("Use an owner-only credentials file (0600)")
            data = yaml.safe_load(stream)
    else:
        if not sys.stdin.isatty():
            raise ValueError("Use a private terminal or set PLATFORM_DELIVERY_CREDENTIALS")
        data = {k: getpass.getpass(k + ": ") if k.endswith("token") else input(k + ": ") for k in keys}
    if not isinstance(data, dict) or set(data) != set(keys) or any(
        not isinstance(v, str) or not v.strip() or not v.isprintable() or
        (k.endswith("user") and ":" in v) for k, v in data.items()
    ):
        raise ValueError("Check credentials fields: " + ", ".join(keys))
    return data


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def check_access(cfg, registry, images, auth, ca):
    context = ssl.create_default_context()
    if ca:
        context.load_verify_locations(cadata=ca)
    client = build_opener(NoRedirect(), HTTPSHandler(context=context))
    url = cfg["origin"] + "/" + cfg["repository"] + ".git"
    writer = "oauth2" if cfg["provider"] == "gitlab" else "x-access-token"
    for service, user, token in (
        ("git-upload-pack", auth["git_user"], auth["git_token"]),
        ("git-receive-pack", writer, auth["writer_token"]),
    ):
        print("Checking", service, url, flush=True)
        request = Request(url + "/info/refs?service=" + service,
                          headers={"Authorization": "Basic " + encode(user + ":" + token)})
        with client.open(request, timeout=20) as response:
            if response.headers.get_content_type() != "application/x-" + service + "-advertisement":
                raise ValueError("Expected Git smart HTTPS")
            if service == "git-upload-pack" and b" refs/heads/main\n" not in response.read().replace(b"\x00", b"\n"):
                raise ValueError("GitOps main is missing")
    basic = "Basic " + encode(auth["registry_user"] + ":" + auth["registry_token"])
    for image, tag in images.items():
        print("Checking", image, tag, flush=True)
        request = Request(f"https://{registry}/v2/{image}/manifests/{tag}", method="HEAD",
                          headers={"Accept": ", ".join(["application/vnd.oci.image.index.v1+json",
                              "application/vnd.oci.image.manifest.v1+json",
                              "application/vnd.docker.distribution.manifest.list.v2+json",
                              "application/vnd.docker.distribution.manifest.v2+json"])})
        request.add_header("Authorization", basic)
        try:
            response = client.open(request, timeout=20)
        except HTTPError as error:
            challenge = error.headers.get("WWW-Authenticate", "")
            if error.code != 401 or not challenge.lower().startswith("bearer "):
                raise
            params = dict(re.findall(r'(\w+)="([^"]*)"', challenge))
            realm = urlsplit(params["realm"])
            if (realm.scheme != "https" or realm.netloc not in (registry, urlsplit(cfg["origin"]).netloc)
                    or realm.query or realm.fragment):
                raise ValueError("Untrusted registry token endpoint")
            query = urlencode(dict(service=params["service"], scope=f"repository:{image}:pull"))
            req = Request(realm.geturl() + "?" + query, headers={"Authorization": basic})
            with client.open(req, timeout=20) as result:
                body = json.load(result)
            request.add_header("Authorization", "Bearer " + (body.get("token") or body["access_token"]))
            response = client.open(request, timeout=20)
        with response:
            if response.status != 200 or not response.headers.get("Docker-Content-Digest"):
                raise ValueError("Expected an OCI manifest digest")
    return url


def kubectl(*args, obj=None):
    cmd = ["kubectl"] if os.getenv("PLATFORM_KUBECONFIG") else ["sudo", "-n", "k3s", "kubectl"]
    timeout = 200 if "rollout" in args else 45
    result = subprocess.run([*cmd, f"--request-timeout={timeout - 5}s", *args], capture_output=True,
                            input=json.dumps(obj) if obj else "", text=True, timeout=timeout)
    if result.returncode:
        raise ValueError("Kubernetes operation failed: " + " ".join(args[:5]))
    return result.stdout


def get(ns, kind, name):
    return json.loads(kubectl("-n", ns, "get", kind, name, "--ignore-not-found", "-o", "json") or "{}")


def resources(cfg, url, registry, auth, ca):
    def secret(ns, name, fields, kind="Opaque", labels=None):
        return dict(apiVersion="v1", kind="Secret", type=kind,
                    metadata=dict(namespace=ns, name=name, labels=labels or {}),
                    data={k: encode(v) for k, v in fields.items()})

    yield secret("argocd", "platform-gitops-reader",
                 dict(type="git", url=url, username=auth["git_user"], password=auth["git_token"]),
                 labels={"argocd.argoproj.io/secret-type": "repository"})
    yield secret("portal", cfg["writerSecret"], {"token": auth["writer_token"]})
    value = encode(auth["registry_user"] + ":" + auth["registry_token"])
    yield secret("portal", cfg["pullSecret"],
                 {".dockerconfigjson": json.dumps({"auths": {registry: {"auth": value}}})},
                 "kubernetes.io/dockerconfigjson")
    if ca:
        for ns, name, key in [("argocd", "argocd-tls-certs-cm", urlsplit(url).hostname),
                              ("portal", "portal-delivery-ca", "ca.crt")]:
            yield dict(apiVersion="v1", kind="ConfigMap", metadata=dict(name=name, namespace=ns), data={key: ca})


def changes(objects, rotate):
    for obj in objects:
        meta = obj["metadata"]
        ns, name = meta["namespace"], meta["name"]
        current = get(ns, obj["kind"], name)
        if not current:
            yield "create", obj
            continue
        data = current.get("data", {})
        if obj["kind"] == "Secret":
            if current["type"] != obj["type"] or data.keys() != obj["data"].keys():
                raise ValueError(f"Unexpected Secret schema at {ns}/{name}")
            if name == "platform-gitops-reader" and data["url"] != obj["data"]["url"]:
                raise ValueError("Existing Argo CD repository differs. Use the provider migration procedure.")
        if (all(data.get(k) == v for k, v in obj["data"].items())
                and all(current["metadata"].get("labels", {}).get(k) == v for k, v in meta.get("labels", {}).items())):
            continue
        if not rotate and name != "portal-auth-ca" and any(k in data for k in obj["data"]):
            raise ValueError(f"{ns}/{name} differs. Review before using --rotate.")
        current.setdefault("data", {}).update(obj["data"])
        current["metadata"].setdefault("labels", {}).update(meta.get("labels", {}))
        current["metadata"].get("annotations", {}).pop("kubectl.kubernetes.io/last-applied-configuration", None)
        yield "replace", current


def verify_portal(url):
    app = get("argocd", "Application", "portal")
    source = app.get("spec", {}).get("source", {})
    status = app.get("status", {})
    if (source.get("repoURL") != url or status.get("sync", {}).get("status") != "Synced"
            or status.get("health", {}).get("status") != "Healthy"):
        raise ValueError("Check the Portal Application source, sync and health in Argo CD")
    for component in ("portal-backend", "portal-frontend"):
        kubectl("-n", "portal", "rollout", "status", "deployment/" + component, "--timeout=180s")


def main(action, inv, foundation, become=""):
    cfg, registry, images = config(Path.cwd(), os.environ["PLATFORM_CLUSTER_ID"])
    path = os.getenv("PLATFORM_DELIVERY_CA")
    ca = Path(path).read_text().strip() + "\n" if path else ""
    if ca and not re.fullmatch(r"(?:-----BEGIN CERTIFICATE-----[A-Za-z0-9+/=\s]+-----END CERTIFICATE-----\s*)+", ca):
        raise ValueError("Expected public CA certificates only")
    if action != "--check" and ca:
        identity = Path("clusters") / os.environ["PLATFORM_CLUSTER_ID"] / "scripts/identity/create-identity-secrets.sh"
        if not identity.exists() or "portal-delivery-ca" not in identity.read_text():
            raise ValueError("Update GitOps to support Portal delivery CA trust")
    auth = credentials()
    url = check_access(cfg, registry, images, auth, ca)
    if action == "--check":
        return
    if action not in ("--apply", "--rotate", "--verify"):
        raise ValueError("Invalid delivery action")
    objects = list(resources(cfg, url, registry, auth, ca))
    if ca:
        # An existing Portal may already trust the identity provider and other CAs.
        # Only replace the exact suffix previously installed by this command.
        previous = get("portal", "ConfigMap", "portal-delivery-ca").get("data", {}).get("ca.crt")
        bundle = get("portal", "ConfigMap", "portal-auth-ca").get("data", {}).get("ca.crt")
        if bundle:
            if previous and bundle.endswith(previous):
                bundle = bundle[:-len(previous)]
            objects.append(dict(apiVersion="v1", kind="ConfigMap",
                                metadata=dict(namespace="portal", name="portal-auth-ca"),
                                data={"ca.crt": bundle.rstrip() + "\n\n" + ca}))
    pending = list(changes(objects, action == "--rotate"))
    if action != "--verify":
        if ca:
            command = ["ansible-playbook", "-i", inv, "ansible/playbooks/registry.yaml",
                       "-e", json.dumps({"delivery_registry": registry, "delivery_ca": ca})]
            if become == "--ask-become-pass" or (not become and not os.getenv("PLATFORM_KUBECONFIG")):
                command.append("-K")
            subprocess.run(command, cwd=foundation, check=True)
        if not kubectl("get", "namespace", "portal", "--ignore-not-found", "-o", "name"):
            kubectl("create", "namespace", "portal")
        for verb, obj in pending:
            print(verb, obj["metadata"]["name"])
            kubectl(verb, "-f", "-", obj=obj)
        reload_names = {cfg["writerSecret"], "portal-auth-ca"}
        if any(obj["metadata"]["name"] in reload_names for _, obj in pending):
            if get("portal", "Deployment", "portal-backend"):
                kubectl("-n", "portal", "rollout", "restart", "deployment/portal-backend")
                kubectl("-n", "portal", "rollout", "status", "deployment/portal-backend", "--timeout=180s")
    if list(changes(objects, False)):
        raise ValueError("Delivery resources are missing")
    if action == "--verify":
        verify_portal(url)
    print("Verified Argo CD and Portal delivery configuration")


if __name__ == "__main__":
    try:
        main(*sys.argv[1:])
    except HTTPError as error:
        sys.exit(f"Delivery access failed (HTTP {error.code})")
    except ValueError as error:
        sys.exit(str(error) if type(error) is ValueError else "Invalid delivery response")
    except Exception as error:
        sys.exit("Delivery failed: " + type(error).__name__)
