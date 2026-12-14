import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(
    0,
    str(
        Path(__file__).resolve().parents[1]
        / "ansible/roles/resource_measurement/library"
    ),
)
from k3s_measure_resources import (
    GIB,
    cgroup_usage,
    interval_usage,
    parse_docker,
    report,
    summary,
)


class ResourceMeasurementTests(unittest.TestCase):
    def setUp(self):
        self.before = {
            "time": 10,
            "ticks": [0] * 8,
            "cores": 8,
            "pods": (10, 1),
            "k3s": (8, 2),
        }
        self.after = {
            "time": 15,
            "ticks": [1500, 0, 500, 1800, 200, 0, 0, 0],
            "cores": 8,
            "memory": 12,
            "swap": 1,
            "pods": (15, 3),
            "k3s": (10.5, 1),
        }

    def test_cpu_excludes_idle_and_iowait(self):
        sample = interval_usage(self.before, self.after, None)
        self.assertEqual(sample["host"], (4, 12))
        self.assertEqual(sample["pods"], (1, 3))
        self.assertEqual(sample["k3s"], (0.5, 1))
        self.assertEqual(sample["system_estimate"], (2.5, 8))

    def test_docker_is_floor_not_addition(self):
        docker = parse_docker("110% 512MiB / 8GiB\n90% 9.5GiB / 16GiB")
        sample = interval_usage(self.before, self.after, docker)
        self.assertEqual(sample["system_estimate"], (2.5, 10))
        result = report([sample] * 120, 8, 32, 30, True)
        self.assertEqual(
            result["estimates"]["k3s_system_reserved"],
            {"cpu": "3300m", "memory": "13312Mi"},
        )
        self.assertEqual(
            result["estimates"]["k3s_kube_reserved"],
            {"cpu": "700m", "memory": "1536Mi"},
        )
        self.assertIsNone(report([sample], 8, 12, 30, True)["estimates"])

    def test_missing_or_reset_counters_withhold_estimates(self):
        for update in ({"k3s": None}, {"pods": (1, 1)}):
            sample = interval_usage(self.before, dict(self.after, **update), None)
            result = report([sample], 8, 32, 30, False)
            self.assertIsNone(result["estimates"])
            self.assertIsNone(result["system_estimate"]["memory_gib"])
        sample = interval_usage(self.before, self.after, None)
        self.assertIsNone(report([sample], 8, 32, 30, True)["estimates"])

    def test_nearest_rank_p95(self):
        self.assertEqual(
            summary(range(1, 121)), {"mean": 60.5, "p95": 114, "peak": 120}
        )

    def test_cgroup_versions(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            name = "kubepods.slice"
            for filename, value in {
                "cpuacct/kubepods.slice/cpuacct.usage": "2500000000",
                "memory/kubepods.slice/memory.usage_in_bytes": str(3 * GIB),
                "memory/kubepods.slice/memory.stat": f"total_inactive_file {GIB}",
            }.items():
                target = root / filename
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text(value)
            self.assertEqual(cgroup_usage(root, name), (2.5, 2))
            (root / "cgroup.controllers").touch()
            group = root / name
            group.mkdir()
            (group / "cpu.stat").write_text("usage_usec 3500000")
            (group / "memory.current").write_text(str(5 * GIB))
            (group / "memory.stat").write_text(f"inactive_file {GIB}")
            self.assertEqual(cgroup_usage(root, name), (3.5, 4))
