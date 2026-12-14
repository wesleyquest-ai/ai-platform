import sys
import unittest
from pathlib import Path

sys.path.insert(
    0, str(Path(__file__).resolve().parents[1] / "ansible/roles/k3s_node/library")
)
from k3s_node_budget import plan, requests, reservation


class NodeBudgetTests(unittest.TestCase):
    def setUp(self):
        self.status = dict(
            nodeInfo=dict(machineID="machine", kubeletVersion="v1.32.0+k3s1"),
            conditions=[dict(type="Ready", status="True")],
            capacity=dict(cpu="8", memory="8Gi"),
            allocatable=dict(cpu="7500m", memory="7580Mi"),
        )
        self.config = dict(systemReserved=dict(cpu="0.5", memory="512Mi"))
        self.params = dict(
            machine="machine",
            system=dict(cpu="1", memory="1Gi"),
            kube=dict(cpu="500m", memory="512Mi"),
        )
        self.table = "Allocated resources:\n  cpu 200m (2%) 3\n  memory 1Gi (12%) 4Gi"

    def budget(self):
        return plan(dict(status=self.status), self.config, self.table, self.params)

    def test_preserves_eviction_margin_and_verifies_restart(self):
        expected = dict(cpu=6500, memory=6556 * 1024**2)
        self.assertEqual(self.budget()["projected"], expected)
        self.params["expected"] = expected
        with self.assertRaises(ValueError):
            self.budget()
        self.status["allocatable"] = dict(cpu="6500m", memory="6556Mi")
        self.config = dict(
            systemReserved=self.params["system"], kubeReserved=self.params["kube"]
        )
        self.assertEqual(self.budget()["projected"], expected)

    def test_rejects_unsafe_requests(self):
        for cpu in ["7.4", "9"]:
            self.params["system"]["cpu"] = cpu
            with self.assertRaises(ValueError):
                self.budget()

    def test_rejects_incomplete_inputs(self):
        with self.assertRaises(ValueError):
            requests("Allocated resources:\n  cpu 0")
        with self.assertRaises(ValueError):
            reservation(dict(cpu="1", memory="256"))

    def test_checks_target(self):
        for key, value in [("machineID", "other"), ("kubeletVersion", "v1.31.9")]:
            with self.subTest(key=key):
                original = self.status["nodeInfo"][key]
                self.status["nodeInfo"][key] = value
                with self.assertRaises(ValueError):
                    self.budget()
                self.status["nodeInfo"][key] = original
        self.status["conditions"] = []
        with self.assertRaises(ValueError):
            self.budget()
