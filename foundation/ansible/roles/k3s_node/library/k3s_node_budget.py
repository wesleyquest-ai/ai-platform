#!/usr/bin/python
"""Read-only preflight and post-restart checks on the delegated K3s server."""

import json
import re
from decimal import Decimal

UNITS = {"": 1, "m": Decimal("0.001"), "n": Decimal("1e-9"), "u": Decimal("1e-6")}
for power, suffix in enumerate("KMGTPE", 1):
    UNITS[suffix + "i"] = 1024**power
    UNITS[suffix if power != 1 else "k"] = 1000**power


def quantity(raw, resource):
    match = re.fullmatch(r"(\d+(?:\.\d+)?)([a-zA-Z]*)", str(raw))
    if not match or match[2] not in UNITS:
        raise ValueError(f"Invalid {resource} quantity: {raw}")
    value = Decimal(match[1]) * UNITS[match[2]]
    if resource == "cpu":
        value *= 1000
    if value != int(value):
        raise ValueError(f"Expected whole mCPU or bytes: {raw}")
    return int(value)


def reservation(values):
    if set(values) != {"cpu", "memory"}:
        raise ValueError("Explicit CPU and memory reservations are required")
    if not re.fullmatch(r"(?:\d+m|\d+(?:\.\d{1,3})?)", str(values["cpu"])):
        raise ValueError("Use cores or whole mCPU for CPU")
    if not re.fullmatch(r"(?:0|\d+(?:Mi|Gi))", str(values["memory"])):
        raise ValueError("Use whole Mi or Gi for memory, or zero")
    return {k: quantity(v, k) for k, v in values.items()}


def requests(description):
    # kubectl accounts for init containers, Pod overhead and completed Pods.
    _, marker, table = description.partition("Allocated resources:")
    if not marker:
        raise ValueError("Missing allocated resources table")
    rows = re.findall(
        r"^[ \t]+(cpu|memory)[ \t]+(\S+)", table.split("Events:", 1)[0], re.M
    )
    if len(rows) != 2 or {k for k, _ in rows} != {"cpu", "memory"}:
        raise ValueError("Cannot verify node CPU and memory requests")
    return {key: quantity(value, key) for key, value in rows}


def plan(node, config, description, params):
    status = node["status"]
    info = status["nodeInfo"]
    if not params["machine"] or info["machineID"] != params["machine"]:
        raise ValueError("Inventory target and Kubernetes machine ID do not match")
    version = re.match(r"^v1\.(\d+)\.", info["kubeletVersion"])
    if not version or int(version[1]) < 32:
        raise ValueError("K3s v1.32+ is required for kubelet drop-ins")
    if not any(
        c["type"] == "Ready" and c["status"] == "True" for c in status["conditions"]
    ):
        raise ValueError("Node is not Ready")
    if config.get("reservedSystemCPUs"):
        raise ValueError(
            "Review existing reservedSystemCPUs before managing CPU reservations"
        )
    used = requests(description)
    desired = {key: reservation(params[key]) for key in ("system", "kube")}
    current = {}
    for key in desired:
        previous = config.get(key + "Reserved") or {}
        if set(previous) - {"cpu", "memory"}:
            raise ValueError("Review existing non-CPU/memory reservations first")
        current[key] = {r: quantity(previous.get(r, "0"), r) for r in used}
    projected = {}
    report = {
        "units": {"cpu": "mCPU", "memory": "bytes"},
        "current": current,
        "desired": desired,
        "requests": used,
        "allocatable": {},
        "capacity": {},
    }
    for resource in used:
        capacity = quantity(status["capacity"][resource], resource)
        actual = quantity(status["allocatable"][resource], resource)
        report["capacity"][resource] = capacity
        report["allocatable"][resource] = actual
        # Preserve the current eviction margin and any other deductions.
        prior = sum(v[resource] for v in current.values())
        target = sum(v[resource] for v in desired.values())
        if actual + prior > capacity:
            raise ValueError(f"Inconsistent {resource} reservation and node status")
        available = actual + prior - target
        if available <= 0 or available < used[resource]:
            raise ValueError(
                f"Unsafe {resource} budget: projected {available}, requests {used[resource]}"
            )
        projected[resource] = available
    if params.get("expected") is not None:
        if current != desired or report["allocatable"] != params["expected"]:
            raise ValueError(
                "Waiting for effective kubelet reservations and Node Allocatable"
            )
    return dict(report, projected=projected)


def main():
    from ansible.module_utils.basic import AnsibleModule

    module = AnsibleModule(
        argument_spec={
            "node": {"type": "str", "required": True},
            "machine": {"type": "str", "required": True, "no_log": True},
            "system": {"type": "dict", "required": True},
            "kube": {"type": "dict", "required": True},
            "expected": {"type": "dict"},
        },
        supports_check_mode=True,
    )
    name = module.params["node"]

    def kubectl(*args):
        rc, output, _ = module.run_command(
            ["k3s", "kubectl", "--request-timeout=10s", *args],
            environ_update={"LC_ALL": "C", "LANG": "C"},
        )
        if rc:
            module.fail_json(msg=f"Cannot read {args[0]} {args[1]} via K3s for {name}")
        return output

    try:
        node = json.loads(kubectl("get", "node", name, "-o", "json"))
        config = json.loads(
            kubectl("get", "--raw", f"/api/v1/nodes/{name}/proxy/configz")
        )
        budget = plan(
            node,
            config["kubeletconfig"],
            kubectl("describe", "node", name),
            module.params,
        )
    except (KeyError, ValueError, TypeError, ArithmeticError) as exc:
        module.fail_json(msg=f"{name}: {exc}")
    module.exit_json(changed=False, budget=budget)


if __name__ == "__main__":
    main()
