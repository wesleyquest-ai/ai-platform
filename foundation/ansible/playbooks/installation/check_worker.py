"""Run on the control plane. Only release workers registered with our pending taint."""

import ipaddress
import json
import secrets
import subprocess
import sys
import time

PENDING = {
    "key": "platform.ai-platform.io/pending",
    "value": "true",
    "effect": "NoSchedule",
}


def kube(*args, body=None):
    return subprocess.check_output(
        ["k3s", "kubectl", "--request-timeout=90s", *args],
        input=json.dumps(body).encode() if body else None,
        timeout=100,
    )


def get(*args):
    return json.loads(kube("get", *args, "-o", "json"))


def policies(node):
    ips = [
        ipaddress.ip_address(a["address"])
        for a in node["status"]["addresses"]
        if a["type"] in ("InternalIP", "ExternalIP")
    ]
    if not ips:
        raise SystemExit("Missing node address")
    for policy in get("networkpolicies", "-A")["items"]:
        meta = policy["metadata"]
        if meta["name"] not in ("service-egress", "workspace-egress"):
            continue
        for rule in policy["spec"].get("egress", []):
            for peer in rule.get("to", []):
                if "ipBlock" not in peer:
                    continue
                block = peer["ipBlock"]
                for ip in ips:
                    if ip in ipaddress.ip_network(block["cidr"]) and not any(
                        ip in ipaddress.ip_network(net)
                        for net in block.get("except", [])
                    ):
                        raise SystemExit(
                            "Exclude {} from {}/{} in GitOps first".format(
                                ip, meta["namespace"], meta["name"]
                            )
                        )


def storage(name):
    classes = {c["metadata"]["name"]: c for c in get("storageclasses")["items"]}
    nfs = bool({"nfs-workspace", "nfs-project"} & classes.keys())
    key = "nfs-workspace" if nfs else "local-path"
    sc = classes.get(key, {})
    driver = "nfs.csi.k8s.io" if nfs else "rancher.io/local-path"
    if sc.get("provisioner") != driver or sc.get("reclaimPolicy") != "Delete":
        raise SystemExit("Check StorageClass " + key)
    if nfs:
        for _ in range(20):
            result = kube("get", "csinode", name, "--ignore-not-found", "-o", "json")
            if result and any(
                d["name"] == driver
                for d in (json.loads(result)["spec"].get("drivers") or [])
            ):
                break
            time.sleep(3)
        else:
            raise SystemExit("NFS CSI driver missing on " + name)
    return key


def probe(name, key):
    ns = "node-check-" + secrets.token_hex(6)
    pvc = {
        "apiVersion": "v1",
        "kind": "PersistentVolumeClaim",
        "metadata": {"name": "data"},
        "spec": {
            "storageClassName": key,
            "resources": {"requests": {"storage": "1Gi"}},
            "accessModes": [
                "ReadWriteMany" if key == "nfs-workspace" else "ReadWriteOnce"
            ],
        },
    }
    target = {
        "matchFields": [{"key": "metadata.name", "operator": "In", "values": [name]}]
    }
    pod = {
        "apiVersion": "v1",
        "kind": "Pod",
        "metadata": {"name": "check"},
        "spec": {
            "restartPolicy": "Never",
            "activeDeadlineSeconds": 90,
            "automountServiceAccountToken": False,
            "affinity": {
                "nodeAffinity": {
                    "requiredDuringSchedulingIgnoredDuringExecution": {
                        "nodeSelectorTerms": [target]
                    }
                }
            },
            "tolerations": [PENDING],
            "securityContext": {
                "runAsNonRoot": True,
                "runAsUser": 1000,
                "runAsGroup": 1000,
                "seccompProfile": {"type": "RuntimeDefault"},
            },
            "volumes": [
                {"name": "data", "persistentVolumeClaim": {"claimName": "data"}}
            ],
            "containers": [
                {
                    "name": "check",
                    "image": "docker.io/library/busybox:1.37.0",
                    "securityContext": {
                        "allowPrivilegeEscalation": False,
                        "capabilities": {"drop": ["ALL"]},
                    },
                    "volumeMounts": [{"name": "data", "mountPath": "/data"}],
                    "command": [
                        "sh",
                        "-ec",
                        "nslookup kubernetes.default.svc.cluster.local. && "
                        'echo ready >/data/check && test "$(cat /data/check)" = ready',
                    ],
                }
            ],
        },
    }
    kube("create", "namespace", ns)
    try:
        for obj in (pvc, pod):
            kube("-n", ns, "create", "-f", "-", body=obj)
        for _ in range(36):
            actual = get("pod", "check", "-n", ns)
            phase = actual["status"].get("phase")
            if phase in ("Succeeded", "Failed"):
                break
            time.sleep(3)
        if phase != "Succeeded" or actual["spec"].get("nodeName") != name:
            print(kube("-n", ns, "get", "events").decode(), file=sys.stderr)
            raise SystemExit(
                "Check DNS, image pull and {} on {}. For NFS review storage --check, "
                "firewall and storage --install, then retry node add.".format(key, name)
            )
        pv = get("pvc", "data", "-n", ns)["spec"]["volumeName"]
    finally:
        kube("delete", "namespace", ns, "--timeout=75s")
    if kube("get", "pv", pv, "--ignore-not-found", "-o", "name").strip():
        kube("wait", "--for=delete", "pv/" + pv, "--timeout=60s")


def admit(name):
    node = get("node", name)
    taints = node["spec"].get("taints", [])
    if PENDING not in taints:
        return
    policies(node)
    probe(name, storage(name))
    current = get("node", name)
    if not any(
        c["type"] == "Ready" and c["status"] == "True"
        for c in current["status"]["conditions"]
    ):
        raise SystemExit("Worker no longer Ready")
    policies(current)
    path = "/spec/taints/" + str(current["spec"]["taints"].index(PENDING))
    patch = [
        {"op": "test", "path": "/metadata/uid", "value": node["metadata"]["uid"]},
        {"op": "test", "path": path, "value": PENDING},
        {"op": "remove", "path": path},
    ]
    kube("patch", "node", name, "--type=json", "-p", json.dumps(patch))
    print("Admitted worker", name)


if __name__ == "__main__":
    admit(sys.argv[1])
