import importlib.util
import json
import unittest
from pathlib import Path
from unittest.mock import patch

script = Path(__file__).parents[1] / "ansible/playbooks/installation/check-worker.py"
spec = importlib.util.spec_from_file_location("worker", script)
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)


class WorkerTests(unittest.TestCase):
    def setUp(self):
        self.node = {
            "metadata": {"uid": "uid"},
            "spec": {"taints": [{"key": "other"}, worker.PENDING]},
            "status": {
                "addresses": [{"type": "InternalIP", "address": "192.0.2.1"}],
                "conditions": [{"type": "Ready", "status": "True"}],
            },
        }
        self.data = {
            "node": self.node,
            "networkpolicies": {"items": []},
            "storageclasses": {
                "items": [
                    {
                        "metadata": {"name": "nfs-workspace"},
                        "provisioner": "nfs.csi.k8s.io",
                        "reclaimPolicy": "Delete",
                    }
                ]
            },
            "pod": {"spec": {"nodeName": "worker"}, "status": {"phase": "Succeeded"}},
            "pvc": {"spec": {"volumeName": "volume"}},
            "csinode": {"spec": {"drivers": [{"name": "nfs.csi.k8s.io"}]}},
        }

        def run(*args, **kwargs):
            if args[0] == "get" and args[1] != "pv":
                return json.dumps(self.data[args[1]]).encode()
            return b""

        mock = patch.object(worker, "kube", side_effect=run)
        self.kube = mock.start()
        self.addCleanup(mock.stop)

    def test_existing_worker(self):
        self.node["spec"]["taints"].pop()
        worker.admit("worker")
        self.assertEqual(self.kube.call_count, 1)

    def test_pending_nfs(self):
        worker.admit("worker")
        calls = self.kube.call_args_list
        pvc, pod = [c.kwargs["body"]["spec"] for c in calls if c.kwargs]
        self.assertEqual(pvc["storageClassName"], "nfs-workspace")
        self.assertEqual(pod["tolerations"], [worker.PENDING])
        self.assertIn("worker", json.dumps(pod["affinity"]))
        self.assertTrue(any(c.args[:2] == ("delete", "namespace") for c in calls))
        self.assertEqual(calls[-1].args[:3], ("patch", "node", "worker"))
        ops = json.loads(calls[-1].args[-1])
        self.assertEqual(ops[0]["value"], "uid")
        self.assertEqual(ops[1]["value"], worker.PENDING)
        self.assertEqual(ops[2], {"op": "remove", "path": "/spec/taints/1"})

    def test_failed_probe_keeps_taint(self):
        self.data["pod"]["status"]["phase"] = "Failed"
        with self.assertRaises(SystemExit):
            worker.admit("worker")
        self.assertEqual(self.kube.call_args.args[:2], ("delete", "namespace"))
        self.assertFalse(any(c.args[0] == "patch" for c in self.kube.call_args_list))

    def test_exposed_node(self):
        self.data["networkpolicies"]["items"].append(
            {
                "metadata": {"name": "service-egress", "namespace": "project-test-dev"},
                "spec": {"egress": [{"to": [{"ipBlock": {"cidr": "0.0.0.0/0"}}]}]},
            }
        )
        with self.assertRaisesRegex(SystemExit, "Exclude"):
            worker.admit("worker")
        self.assertEqual(self.kube.call_count, 2)

    def test_local_and_incomplete_storage(self):
        self.data["storageclasses"]["items"] = [
            {
                "metadata": {"name": "local-path"},
                "provisioner": "rancher.io/local-path",
                "reclaimPolicy": "Delete",
            }
        ]
        self.assertEqual(worker.storage("worker"), "local-path")
        self.data["storageclasses"]["items"].append(
            {"metadata": {"name": "nfs-project"}}
        )
        with self.assertRaises(SystemExit):
            worker.admit("worker")
