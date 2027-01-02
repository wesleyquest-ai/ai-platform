"""Isolated GitLab delivery verification. Run on the K3s/GitLab host."""

import argparse
import base64
import json
import re
import subprocess
import sys
import time
from pathlib import Path

NS = "portal-gitlab-test"
APP = "gitlab-portal-test"
ARGO = "argocd"
LABEL = "ai-platform.io/gitlab-test"
DEST = "https://kubernetes.default.svc"
NAMES = ["portal-backend", "portal-frontend"]


def kube(*args, obj=None):
    return (
        subprocess.check_output(
            ["sudo", "k3s", "kubectl", "--request-timeout=30s", *args],
            input=json.dumps(obj).encode() if obj else None,
            stderr=subprocess.PIPE if obj and obj["kind"] == "Secret" else None,
        )
        .decode()
        .strip()
    )


def resource(kind, name, ns="", api="v1", **fields):
    meta = {"name": name, "labels": {LABEL: APP}}
    if ns:
        meta["namespace"] = ns
    return dict(apiVersion=api, kind=kind, metadata=meta, **fields)


def create(obj):
    try:
        print(kube("create", "-f", "-", obj=obj), flush=True)
    except subprocess.CalledProcessError:
        sys.exit("Cannot create " + obj["kind"] + " " + obj["metadata"]["name"])


def get(kind, name, ns):
    raw = kube(
        "get",
        kind,
        name,
        *(["-n", ns] if ns else []),
        "--ignore-not-found",
        "-o",
        "json",
    )
    return json.loads(raw) if raw else {}


def patches():
    result = []
    for kind, name, version in [
        ("ConfigMap", "portal-verification", "v1"),
        ("Job", "portal-verify", "batch/v1"),
        ("ServiceAccount", "portal-reader", "v1"),
        ("ConfigMap", "portal-projects", "v1"),
        ("ConfigMap", "pipeline-catalog", "v1"),
        ("ConfigMap", "pipeline-catalog-prod", "v1"),
        ("Ingress", "workspace", "networking.k8s.io/v1"),
        ("Ingress", "service-gateway", "networking.k8s.io/v1"),
        ("Service", "portal-session-redis", "v1"),
        ("Deployment", "portal-session-redis", "apps/v1"),
        ("Ingress", "portal", "networking.k8s.io/v1"),
        ("NetworkPolicy", "portal-session-redis", "networking.k8s.io/v1"),
    ]:
        result.append(
            {
                "patch": json.dumps(
                    {
                        "apiVersion": version,
                        "kind": kind,
                        "metadata": {"name": name},
                        "$patch": "delete",
                    }
                )
            }
        )
    for name in NAMES:
        pod = "/spec/template/spec/"
        ops = [
            {"op": "add", "path": pod + "automountServiceAccountToken", "value": False},
            {
                "op": "add",
                "path": pod + "containers/0/imagePullPolicy",
                "value": "Always",
            },
        ]
        if name == "portal-backend":
            ops += [
                {"op": "remove", "path": pod + key}
                for key in [
                    "serviceAccountName",
                    "volumes",
                    "containers/0/env",
                    "containers/0/volumeMounts",
                ]
            ]
            ops.append({"op": "replace", "path": "/spec/replicas", "value": 1})
        result.append(
            {"target": {"kind": "Deployment", "name": name}, "patch": json.dumps(ops)}
        )
    return result


def application(url, revision):
    source = {
        "repoURL": url,
        "targetRevision": revision,
        "path": "apps/portal/overlays/main",
        "kustomize": {"namespace": NS, "patches": patches()},
    }
    return resource(
        "Application",
        APP,
        ARGO,
        "argoproj.io/v1alpha1",
        spec={
            "project": APP,
            "source": source,
            "destination": {"server": DEST, "namespace": NS},
            "syncPolicy": {"automated": {"prune": False}},
        },
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["apply", "status", "remove"])
    parser.add_argument("--group", required=True)
    parser.add_argument("--revision")
    parser.add_argument("--tag")
    args = parser.parse_args()
    if not re.fullmatch(r"[\w.-]+(/[\w.-]+)*", args.group):
        parser.error("Invalid GitLab group")
    conf = {}
    for line in Path(__file__).with_name(".env").read_text().splitlines():
        k, _, v = line.partition("=")
        conf[k] = v.strip().strip("'\"")
    host = conf["GITLAB_HOST"]
    web = conf.get("GITLAB_HTTPS_PORT", "8443")
    registry = host + ":" + conf.get("GITLAB_REGISTRY_PORT", "5050")
    if not re.fullmatch(r"[a-zA-Z0-9.-]+:[0-9]+", registry) or not web.isdigit():
        parser.error("Invalid server settings")
    url = f"https://{host}:{web}/{args.group}/gitops.git"
    items = [
        ("applications.argoproj.io", APP, ARGO),
        ("secret", APP, ARGO),
        ("appprojects.argoproj.io", APP, ARGO),
        ("namespace", NS, ""),
    ]
    if args.action == "status":
        kube_status()
        return
    existing = [(item, get(*item)) for item in items]
    for item, obj in existing:
        if obj and (
            args.action == "apply"
            or obj["metadata"].get("labels", {}).get(LABEL) != APP
        ):
            sys.exit(
                "Refusing to overwrite or delete an existing resource: " + str(item)
            )
    if args.action == "remove":
        for (kind, name, ns), obj in existing:
            if obj:
                print(
                    kube(
                        "delete",
                        kind,
                        name,
                        *(["-n", ns] if ns else []),
                        "--wait=false",
                    )
                )
        return
    if not all(
        re.fullmatch("[a-f0-9]{40}", x or "") for x in (args.revision, args.tag)
    ):
        parser.error("Supply full GitOps SHA and image SHA")
    app = application(url, args.revision)
    kube("create", "--dry-run=server", "-f", "-", obj=app)
    if not get("application", "portal", ARGO):
        sys.exit("Missing baseline portal application")
    create(resource("Namespace", NS))
    project = {
        "sourceRepos": [url],
        "destinations": [{"server": DEST, "namespace": NS}],
        "namespaceResourceWhitelist": [
            {"group": "", "kind": "Service"},
            {"group": "apps", "kind": "Deployment"},
        ],
        "clusterResourceBlacklist": [{"group": "*", "kind": "*"}],
    }
    create(resource("AppProject", APP, ARGO, "argoproj.io/v1alpha1", spec=project))
    print("Creating short-lived read-only GitLab deploy tokens ...", flush=True)
    keys = tokens(args.group, args.revision, args.tag, registry)
    username, password = keys["ai-platform"]
    auth = base64.b64encode((username + ":" + password).encode()).decode()
    config = json.dumps({"auths": {registry: {"auth": auth}}})
    create(
        resource(
            "Secret",
            "gitlab-pull",
            NS,
            type="kubernetes.io/dockerconfigjson",
            stringData={".dockerconfigjson": config},
        )
    )
    username, password = keys["gitops"]
    repo = resource(
        "Secret",
        APP,
        ARGO,
        stringData={
            "type": "git",
            "url": url,
            "project": APP,
            "username": username,
            "password": password,
        },
    )
    repo["metadata"]["labels"]["argocd.argoproj.io/secret-type"] = "repository"
    create(repo)
    create(app)
    for _ in range(36):
        status = get(*items[0]).get("status", {})
        if (
            status.get("sync", {}).get("revision") == args.revision
            and status["sync"].get("status") == "Synced"
            and status.get("health", {}).get("status") == "Healthy"
        ):
            break
        time.sleep(5)
    kube_status()
    for name in NAMES:
        dep = get("deployment", name, NS)
        expected = registry + "/" + args.group + "/ai-platform/" + name + ":" + args.tag
        if (
            not dep
            or dep["spec"]["template"]["spec"]["containers"][0]["image"] != expected
        ):
            sys.exit("Unexpected or missing deployment: " + name)
    if (
        status.get("sync", {}).get("revision") != args.revision
        or status["sync"].get("status") != "Synced"
        or status.get("health", {}).get("status") != "Healthy"
    ):
        sys.exit("Argo CD is not ready yet")
    proxy = "/api/v1/namespaces/" + NS + "/services/http:portal-frontend:http/proxy/"
    print(kube("get", "--raw", proxy + "api/v1/health"))
    html = kube("get", "--raw", proxy)
    if 'id="root"' not in html:
        sys.exit("Unexpected frontend HTML")
    print("Frontend HTML and health endpoint responded")


def kube_status():
    print(
        kube(
            "-n",
            ARGO,
            "get",
            "applications.argoproj.io",
            APP,
            "portal",
            "-o",
            "custom-columns=APP:.metadata.name,SYNC:.status.sync.status,HEALTH:.status.health.status,REV:.status.sync.revision",
        )
    )
    print(kube("-n", NS, "get", "pods", "-o", "wide"))


def tokens(group, revision, tag, registry):
    ruby = """
    group,revision,tag,registry = JSON.parse(ENV.fetch('PORTAL_TEST'))
    gitops=Project.find_by_full_path(group+'/gitops')
    source=Project.find_by_full_path(group+'/ai-platform')
    raise 'GitLab revision mismatch' unless gitops.repository.commit('main').id==revision && source.repository.commit('main').id==tag
    manifest=gitops.repository.blob_at(revision,'apps/portal/overlays/main/kustomization.yaml').data
    images=YAML.safe_load(manifest)['images']
    %w[backend frontend].each do |c|
      raise 'Image mismatch' unless images.include?({'name'=>registry+'/'+group+'/ai-platform/portal-'+c,'newTag'=>tag})
    end
    output={}
    [[gitops,:read_repository],[source,:read_registry]].each do |p,scope|
      params={name:'portal-gitlab-test-'+revision[0,8],expires_at:2.hours.from_now.utc.iso8601,scope=>true}
      result=Projects::DeployTokens::CreateService.new(p,p.creator,params).execute
      raise 'Deploy token creation failed' unless result[:status]==:success
      t=result[:deploy_token]
      output[p.path]=[t.username,t.token]
    end
    puts JSON.generate(output)
    """
    result = subprocess.run(
        [
            "sudo",
            "docker",
            "compose",
            "exec",
            "-T",
            "-e",
            "PORTAL_TEST=" + json.dumps([group, revision, tag, registry]),
            "gitlab",
            "gitlab-rails",
            "runner",
            ruby,
        ],
        check=False,
        stdout=subprocess.PIPE,
        cwd=str(Path(__file__).resolve().parent),
    )
    if result.returncode:
        sys.exit(
            "GitLab token setup failed. Check project revisions and GitLab service."
        )
    return json.loads(result.stdout.splitlines()[-1])


if __name__ == "__main__":
    main()
