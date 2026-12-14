#!/usr/bin/python
"""Sample Linux node counters. No changes to kubelet, workloads or cluster state."""

import math
import re
import shutil
import statistics
import subprocess
import time
from pathlib import Path

GIB = 1024**3


def counters(path):
    return {
        line.split()[0].rstrip(":"): int(line.split()[1])
        for line in path.read_text().splitlines()
    }


def cgroup_usage(root, name):
    """Cumulative CPU seconds and working set in GiB, including descendants."""
    if (root / "cgroup.controllers").exists():
        group = root / name
        cpu = counters(group / "cpu.stat")["usage_usec"] / 1e6
        memory = int((group / "memory.current").read_text())
        inactive = counters(group / "memory.stat")["inactive_file"]
    else:
        group = root / "memory" / name
        cpu = int((root / "cpuacct" / name / "cpuacct.usage").read_text()) / 1e9
        memory = int((group / "memory.usage_in_bytes").read_text())
        inactive = counters(group / "memory.stat")["total_inactive_file"]
    return cpu, max(0, memory - inactive) / GIB


def read_group(root, *names):
    for name in names:
        try:
            return cgroup_usage(root, name)
        except (OSError, KeyError, ValueError):
            continue
    return None


def snapshot(service):
    root = Path("/sys/fs/cgroup")
    mem = counters(Path("/proc/meminfo"))
    lines = Path("/proc/stat").read_text().splitlines()
    return {
        "time": time.monotonic(),
        "ticks": list(map(int, lines[0].split()[1:9])),
        "cores": sum(line.startswith("cpu") for line in lines) - 1,
        "capacity": mem["MemTotal"] / 1024**2,
        "memory": (mem["MemTotal"] - mem["MemAvailable"]) / 1024**2,
        "swap": (mem["SwapTotal"] - mem["SwapFree"]) / 1024**2,
        "pods": read_group(root, "kubepods.slice", "kubepods"),
        "k3s": read_group(root, f"system.slice/{service}.service"),
    }


def parse_docker(output):
    cpu = memory = 0
    for line in output.splitlines():
        percent, used, *_ = line.split()
        match = re.fullmatch(r"([0-9.]+)(B|KiB|MiB|GiB|TiB)", used)
        if not match or not percent.endswith("%"):
            raise ValueError("Unrecognized docker stats units")
        cpu += float(percent[:-1]) / 100
        memory += float(match[1]) * 1024 ** (
            ["B", "KiB", "MiB", "GiB", "TiB"].index(match[2]) - 3
        )
    return cpu, memory


def docker_usage(binary):
    if not binary:
        return None
    try:
        output = subprocess.check_output(
            [binary, "stats", "--no-stream", "--format", "{{.CPUPerc}} {{.MemUsage}}"],
            text=True,
            stderr=subprocess.DEVNULL,
            timeout=4,
        )
        return parse_docker(output)
    except (OSError, ValueError, subprocess.SubprocessError):
        return None


def interval_usage(before, after, docker):
    elapsed = after["time"] - before["time"]
    delta = [b - a for a, b in zip(before["ticks"], after["ticks"])]
    total = sum(delta)
    if total <= 0 or elapsed <= 0 or before["cores"] != after["cores"]:
        raise ValueError("Unstable host CPU counters or changed CPU count")
    busy = after["cores"] * (total - delta[3] - delta[4]) / total
    sample = {"host": (busy, after["memory"]), "swap_gib": after["swap"]}
    if docker is not None:
        sample["docker"] = docker
    for key in ("pods", "k3s"):
        old, new = before[key], after[key]
        if old and new and new[0] >= old[0]:
            sample[key] = ((new[0] - old[0]) / elapsed, new[1])
    if "pods" in sample and "k3s" in sample:
        # Different cache accounting can make the residual smaller than Docker.
        sample["system_estimate"] = tuple(
            max(host - pods - kube, containers, 0)
            for host, pods, kube, containers in zip(
                sample["host"],
                sample["pods"],
                sample["k3s"],
                sample.get("docker", (0, 0)),
            )
        )
    return sample


def summary(values):
    ordered = sorted(values)
    return {
        "mean": round(statistics.mean(ordered), 4),
        "p95": round(ordered[math.ceil(len(ordered) * 0.95) - 1], 4),
        "peak": round(ordered[-1], 4),
    }


def estimate(values, margin):
    # Round CPU to the next 100m and memory to the next 256Mi.
    cpu, memory = map(max, zip(*values))
    return math.ceil(cpu * (100 + margin) / 10) * 100, math.ceil(
        memory * (100 + margin) / 25
    ) * 256


def report(samples, cores, capacity, headroom, docker_installed):
    result = {
        "intervals": len(samples),
        "capacity": {"cpu_cores": cores, "memory_gib": round(capacity, 3)},
        "swap_gib": summary([s["swap_gib"] for s in samples]),
        "headroom_percent": headroom,
        "estimates": None,
        "notes": [],
    }
    groups = {}
    for key in ("host", "docker", "k3s", "pods", "system_estimate"):
        values = [s[key] for s in samples if key in s]
        groups[key] = values
        result[key] = {
            "samples": len(values),
            "cpu_cores": summary([v[0] for v in values]) if values else None,
            "memory_gib": summary([v[1] for v in values]) if values else None,
        }
    if not docker_installed:
        result["notes"].append("Docker CLI unavailable. Check for external workloads.")
    required = ["system_estimate"] + (["docker"] if docker_installed else [])
    if any(len(groups[key]) != len(samples) for key in required):
        result["notes"].append(
            "Incomplete cgroup or Docker measurements. No split estimates."
        )
        return result
    system = estimate(groups["system_estimate"], headroom)
    kube = estimate(groups["k3s"], headroom)
    if system[0] + kube[0] >= cores * 1000 or system[1] + kube[1] >= capacity * 1024:
        result["notes"].append("Estimates exhaust node capacity. Review workloads.")
        return result
    result["estimates"] = {
        key: {"cpu": f"{cpu}m", "memory": f"{mem}Mi"}
        for key, (cpu, mem) in (
            ("k3s_system_reserved", system),
            ("k3s_kube_reserved", kube),
        )
    }
    result["notes"].append(
        "Review peaks, host limits and pending workloads before configure-nodes --check."
    )
    return result


def measure(duration, interval, headroom, service):
    docker = shutil.which("docker")
    samples = []
    before = snapshot(service)
    start = before["time"]
    for offset in range(interval, duration + 1, interval):
        containers = docker_usage(docker)
        time.sleep(max(0, start + offset - time.monotonic()))
        after = snapshot(service)
        samples.append(interval_usage(before, after, containers))
        before = after
    result = report(samples, after["cores"], after["capacity"], headroom, bool(docker))
    result["elapsed_seconds"] = round(after["time"] - start, 2)
    return result


def main():
    from ansible.module_utils.basic import AnsibleModule

    module = AnsibleModule(
        argument_spec={
            "duration": {"type": "int", "required": True},
            "interval": {"type": "int", "required": True},
            "headroom": {"type": "int", "required": True},
            "service": {"choices": ["k3s", "k3s-agent"], "required": True},
        }
    )
    try:
        result = measure(**module.params)
    except (OSError, ValueError, KeyError) as exc:
        module.fail_json(msg=f"Cannot measure host resources: {exc}")
    module.exit_json(changed=False, report=result)


if __name__ == "__main__":
    main()
