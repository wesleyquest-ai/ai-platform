"""Opt-in, transient managed-NFS test. Run from a checkout containing gitops."""

import argparse
import ipaddress
import json
import secrets
import subprocess
import sys
import uuid
from pathlib import Path

from verify import APP, AUTH, CLIENT, PYTHON, TRAEFIK, USERS, config

ROOT = Path(__file__).resolve().parents[2] / "gitops"
sys.path.insert(0, str(ROOT / "clusters/main/scripts"))
sys.path.insert(0, str(ROOT / "projects"))
from common.cluster_access import KUBECTL, prepare
from common.nfs import CLUSTER, project_ids
from common.port_forward import port_forward
from project_renderer import storage_objects
from storage_config import project_profile

LABEL = "app.kubernetes.io/name"
PROBE = """
import socket, sys, os
from pathlib import Path
user, peer, server, mode = sys.argv[1:]
home = Path('/home/workspace/private')
project = Path('/project')
def require(ok, why):
    if not ok: raise RuntimeError(why)
require(not Path('/var/run/secrets/kubernetes.io/serviceaccount/token').exists(), 'token mounted')
require(os.statvfs('/shared').f_flag & os.ST_RDONLY, 'shared mount writable')
if mode == 'new':
    require(not home.exists(), 'home already populated')
    home.write_text(user)
    (project/user).write_text(user)
require(home.read_text()==user, 'wrong home')
require((project/user).read_text()==user, 'project data lost')
if peer or mode == 'restart':
    other = 'alice' if user=='bob' else 'bob'
    require((project/other).read_text()==other, 'project sharing failed')
for host, port in [(peer,8000),(server,2049)]:
    if host:
        with socket.socket() as s:
            s.settimeout(2)
            require(s.connect_ex((host,port))!=0, 'direct connection allowed on '+str(port))
print('storage and isolation OK', flush=True)
"""


def kubectl(*args, obj=None):
    return subprocess.run(
        [*KUBECTL, "--request-timeout=150s", *args],
        input=json.dumps(obj) if obj else None,
        text=True,
        stdout=subprocess.PIPE,
        check=True,
        timeout=165,
    ).stdout.strip()


def get(kind, name, *args):
    return json.loads(kubectl("get", kind, name, *args, "-o", "json"))


def create(obj):
    kubectl("create", "-f", "-", obj=obj)


def resource(kind, name, spec, version="v1"):
    return {
        "apiVersion": version,
        "kind": kind,
        "metadata": {"name": name},
        "spec": spec,
    }


def load_profile(cluster):
    profile = project_profile(
        (cluster / "config/storage.yaml").read_text(),
        (cluster / "config/nfs.yaml").read_text(),
        project_ids(cluster),
    )
    if not profile:
        raise ValueError(
            "Select nfs-workspace in storage.yaml before running this test"
        )
    return profile


def validate(profile, classes):
    if profile.get("cleanup") != "managed" or "exports" in profile:
        raise ValueError("Only managed NFS with disposable dynamic PVCs is supported")
    server = str(ipaddress.IPv4Address(profile["server"]))
    for sc in classes:
        params = sc["parameters"]
        if not (
            sc["provisioner"] == "nfs.csi.k8s.io"
            and sc.get("reclaimPolicy") == "Delete"
            and sc.get("volumeBindingMode") == "Immediate"
            and params.get("server") == server
            and params.get("onDelete") == "delete"
            and params.get("subDir") == "${pvc.metadata.namespace}/${pv.metadata.name}"
        ):
            raise ValueError("Unexpected StorageClass: " + sc["metadata"]["name"])
    root = profile["shared"].removesuffix("/shared")
    if (
        not root
        or profile["shared"] != root + "/shared"
        or [sc["parameters"]["share"] for sc in classes]
        != [root + "/workspaces", root + "/projects"]
    ):
        raise ValueError("Storage profile and live NFS exports differ")


def pod(name, image, args, volumes=(), node=None):
    container = {
        "name": name,
        "image": image,
        "args": args,
        "resources": {
            "requests": {"cpu": "20m", "memory": "32Mi"},
            "limits": {"cpu": "500m", "memory": "192Mi"},
        },
        "securityContext": {
            "allowPrivilegeEscalation": False,
            "capabilities": {"drop": ["ALL"]},
        },
        "readinessProbe": {
            "tcpSocket": {"port": 8080 if name == "gateway" else 8000},
            "periodSeconds": 2,
        },
    }
    spec = {
        "restartPolicy": "Never",
        "terminationGracePeriodSeconds": 2,
        "automountServiceAccountToken": False,
        "enableServiceLinks": False,
        "securityContext": {
            "runAsUser": 1000,
            "runAsGroup": 1000,
            "runAsNonRoot": True,
            "seccompProfile": {"type": "RuntimeDefault"},
        },
        "containers": [container],
    }
    if node:
        spec["nodeSelector"] = {"kubernetes.io/hostname": node}
    if volumes:
        spec["volumes"] = []
        container["volumeMounts"] = []
        for key, source, path, ro in volumes:
            spec["volumes"].append({"name": key, **source})
            container["volumeMounts"].append(
                {"name": key, "mountPath": path, "readOnly": ro}
            )
    result = resource("Pod", name, spec)
    result["metadata"]["labels"] = {LABEL: name}
    return result


def workspace(user, home, server, peer="", restart=False, node=None):
    volumes = [
        (key, {"persistentVolumeClaim": {"claimName": claim, "readOnly": ro}}, path, ro)
        for key, claim, path, ro in [
            ("home", home, "/home/workspace", False),
            ("project", "project-storage", "/project", False),
            ("shared", "shared-storage", "/shared", True),
        ]
    ]
    return pod(
        user,
        PYTHON,
        [
            "python",
            "-c",
            PROBE + APP,
            user,
            peer,
            server,
            "restart" if restart else "new",
        ],
        volumes,
        node,
    )


def policies():
    for name in (*USERS, "auth", "gateway"):
        spec = {
            "podSelector": {"matchLabels": {LABEL: name}},
            "policyTypes": ["Ingress"],
        }
        if name != "gateway":
            spec["ingress"] = [
                {
                    "from": [{"podSelector": {"matchLabels": {LABEL: "gateway"}}}],
                    "ports": [{"port": 8000, "protocol": "TCP"}],
                }
            ]
            spec["policyTypes"].append("Egress")
            spec["egress"] = []
        yield resource("NetworkPolicy", name, spec, "networking.k8s.io/v1")


def wait_deleted(kind, name):
    kubectl("wait", "--for=delete", kind + "/" + name, "--timeout=120s")


def run(profile, nodes):
    key = "project-check-" + secrets.token_hex(6)
    ns = key + "-dev"
    scope = ["-n", ns]
    homes = {u: "ws-" + str(uuid.uuid4()) for u in USERS}
    dynamic = {}
    static = None

    def add(obj):
        obj["metadata"]["namespace"] = ns
        create(obj)

    def delete(kind, name):
        kubectl(*scope, "delete", kind, name, "--timeout=90s")

    def start(obj):
        name = obj["metadata"]["name"]
        add(obj)
        try:
            kubectl(
                *scope, "wait", "--for=condition=Ready", "pod/" + name, "--timeout=120s"
            )
        except subprocess.CalledProcessError:
            if name in USERS:
                print(kubectl(*scope, "logs", name, "--tail=10"))
            raise
        live = get("pod", name, *scope)
        print("Ready", name, live["spec"]["nodeName"], flush=True)
        return live["status"]["podIP"]

    def check(*cases):
        with port_forward(KUBECTL, ns, "pod/gateway", 8080) as port:
            result = subprocess.run(
                [sys.executable, "-c", CLIENT, "127.0.0.1", str(port)],
                input=json.dumps(cases),
                text=True,
                check=False,
                timeout=90,
            )
            if result.returncode:
                print(kubectl(*scope, "logs", "gateway", "--tail=10"), file=sys.stderr)
                raise SystemExit(
                    "Workspace HTTP check failed. See gateway diagnostics above."
                )

    print("Temporary namespace", ns, flush=True)
    create(
        {
            "apiVersion": "v1",
            "kind": "Namespace",
            "metadata": {
                "name": ns,
                "labels": {"pod-security.kubernetes.io/enforce": "restricted"},
            },
        }
    )
    try:
        for obj in policies():
            add(obj)
        for obj in storage_objects(key, profile):
            meta = obj["metadata"] = {"name": obj["metadata"]["name"]}
            if obj["kind"] == "PersistentVolume":
                create(obj)
                static = meta["name"]
            else:
                add(obj)
        for home in homes.values():
            add(
                resource(
                    "PersistentVolumeClaim",
                    home,
                    {
                        "storageClassName": "nfs-workspace",
                        "accessModes": ["ReadWriteMany"],
                        "resources": {"requests": {"storage": "1Gi"}},
                    },
                )
            )
        for name in ["project-storage", "shared-storage", *homes.values()]:
            kubectl(
                *scope,
                "wait",
                "--for=jsonpath={.status.phase}=Bound",
                "pvc/" + name,
                "--timeout=120s",
            )
            if name != "shared-storage":
                dynamic[name] = get("pvc", name, *scope)["spec"]["volumeName"]
        for name in (*USERS, "auth"):
            add(
                resource(
                    "Service",
                    name,
                    {"selector": {LABEL: name}, "ports": [{"port": 8000}]},
                )
            )
        tokens = {u: "Bearer " + secrets.token_hex(24) for u in USERS}

        def auth(users):
            secret = "sessions-" + secrets.token_hex(4)
            add(
                {
                    "apiVersion": "v1",
                    "kind": "Secret",
                    "metadata": {"name": secret},
                    "stringData": {
                        "sessions": json.dumps({tokens[u]: u for u in users})
                    },
                }
            )
            start(
                pod(
                    "auth",
                    PYTHON,
                    [
                        "python",
                        "-c",
                        AUTH,
                        "--mounted",
                    ],
                    [("keys", {"secret": {"secretName": secret}}, "/keys", True)],
                )
            )

        auth(USERS)
        add(
            {
                "kind": "ConfigMap",
                "apiVersion": "v1",
                "metadata": {"name": "routes"},
                "data": {"routes.yaml": config()},
            }
        )
        start(
            pod(
                "gateway",
                TRAEFIK,
                [
                    "--entrypoints.web.address=:8080",
                    "--providers.file.filename=/routes/routes.yaml",
                    "--providers.file.watch=false",
                    "--global.checknewversion=false",
                ],
                [("routes", {"configMap": {"name": "routes"}}, "/routes", True)],
            )
        )
        server = profile["server"]
        alice = start(workspace("alice", homes["alice"], server, node=nodes[0]))
        bob = start(workspace("bob", homes["bob"], server, alice, node=nodes[1]))
        own = [(u, tokens[u], 200, u) for u in USERS]
        check(
            *own,
            ("alice", "", 403, ""),
            ("alice", tokens["bob"], 403, ""),
            ("bob", tokens["alice"], 403, ""),
        )
        print("PASS owner access and project sharing")
        delete("pod", "alice")
        check(own[1])
        start(workspace("alice", homes["alice"], server, bob, True, nodes[1]))
        check(*own)
        print("PASS restart with retained home and bidirectional isolation")
        delete("pod", "auth")
        print("Checking auth outage (up to 40 seconds)", flush=True)
        check(("bob", tokens["bob"], 500, ""))
        auth(["bob"])
        check(("alice", tokens["alice"], 403, ""), own[1])
        print("PASS auth outage and revocation on new requests")
        delete("pod", "alice")
        delete("pvc", homes["alice"])
        wait_deleted("pv", dynamic.pop(homes["alice"]))
        delete("pod", "bob")
        start(workspace("bob", homes["bob"], server, restart=True, node=nodes[0]))
        check(own[1])
        print("PASS independent home deletion")
    finally:
        print("Cleaning", ns, static, dynamic, flush=True)
        kubectl("delete", "namespace", ns, "--timeout=120s")
        if static:
            kubectl("delete", "pv", static, "--timeout=90s")
        for volume in dynamic.values():
            wait_deleted("pv", volume)
    print("PASS temporary namespace and PV cleanup")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run-test", action="store_true")
    parser.add_argument(
        "--nodes", nargs=2, metavar=("FIRST_HOSTNAME", "SECOND_HOSTNAME")
    )
    args = parser.parse_args()
    try:
        profile = load_profile(CLUSTER)
        prepare()
        validate(
            profile, [get("sc", name) for name in ("nfs-workspace", "nfs-project")]
        )
    except (ValueError, FileNotFoundError) as exc:
        parser.error(str(exc))
    print("Managed NFS profile matches both live StorageClasses.")
    print(kubectl("get", "nodes", "-L", "kubernetes.io/hostname"))
    if args.run_test:
        run(profile, args.nodes or [None, None])
    else:
        print("Check only. Add --run-test to create disposable resources.")
