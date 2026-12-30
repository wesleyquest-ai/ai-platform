"""Offline resource contract and cleanup tests."""

import unittest
from contextlib import nullcontext, redirect_stdout
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import k3s
from kubernetes_validate import validate

PROFILE = {
    "server": "192.0.2.5",
    "cleanup": "managed",
    "shared": "/example/shared",
    "projectGi": 5,
    "sharedGi": 5,
}


class TestWorkspace(unittest.TestCase):
    def test_yaml_profile_without_generated_file(self):
        with TemporaryDirectory() as tmp:
            cluster = Path(tmp) / "clusters/main"
            (cluster / "config").mkdir(parents=True)
            (cluster / "config/storage.yaml").write_text(
                "storage:\n  workspace: {storageClass: nfs-workspace}\n  database: {storageClass: local-path}\n"
            )
            (cluster / "config/nfs.yaml").write_text(
                "projects: auto\nprojectGi: 5\nsharedGi: 5\nbackend: managed-nfs\n"
                "server: 192.0.2.5\nrootPath: /exports/demo\nmount: /exports\nminFreeGi: 20\n"
            )
            self.assertEqual(
                k3s.load_profile(cluster),
                {**PROFILE, "shared": "/exports/demo/main/shared"},
            )

    def test_storage_guard(self):
        classes = [
            {
                "metadata": {"name": purpose},
                "provisioner": "nfs.csi.k8s.io",
                "reclaimPolicy": "Delete",
                "volumeBindingMode": "Immediate",
                "parameters": {
                    "server": PROFILE["server"],
                    "share": "/example/" + purpose,
                    "onDelete": "delete",
                    "subDir": "${pvc.metadata.namespace}/${pv.metadata.name}",
                },
            }
            for purpose in ("workspaces", "projects")
        ]
        k3s.validate(PROFILE, classes)
        with self.assertRaises(ValueError):
            k3s.validate(dict(PROFILE, cleanup="manual"), classes)
        classes[1]["parameters"]["subDir"] = "fixed"
        with self.assertRaises(ValueError):
            k3s.validate(PROFILE, classes)

    def simulate(self, fail=False):
        created = []
        commands = []

        def create(obj):
            validate(obj, "1.37.0", strict=True)
            created.append(obj)

        def get(kind, name, *args):
            if kind == "pvc":
                return {"spec": {"volumeName": "pv-" + name}}
            if fail and name == "alice":
                raise RuntimeError("probe failed")
            return {"status": {"podIP": "192.0.2.10"}, "spec": {"nodeName": "demo"}}

        with (
            patch.object(k3s, "create", create),
            patch.object(k3s, "get", get),
            patch.object(k3s, "kubectl", lambda *cmd: commands.append(cmd)),
            patch.object(k3s, "port_forward", return_value=nullcontext(12345)),
            patch.object(
                k3s.subprocess,
                "run",
                return_value=k3s.subprocess.CompletedProcess([], 0),
            ),
            redirect_stdout(StringIO()),
        ):
            if fail:
                with self.assertRaisesRegex(RuntimeError, "probe failed"):
                    k3s.run(PROFILE, ["first", "second"])
            else:
                k3s.run(PROFILE, ["first", "second"])
        ns = created[0]["metadata"]["name"]
        self.assertIn(("delete", "namespace", ns, "--timeout=120s"), commands)
        self.assertIn(
            ("delete", "pv", ns.removesuffix("-dev") + "-shared", "--timeout=90s"),
            commands,
        )
        for obj in created[1:]:
            if obj["kind"] == "PersistentVolume":
                self.assertTrue(obj["spec"]["csi"]["readOnly"])
                self.assertEqual(obj["spec"]["persistentVolumeReclaimPolicy"], "Retain")
            else:
                self.assertEqual(obj["metadata"]["namespace"], ns)
        return created

    def test_failure_cleanup(self):
        self.simulate(True)

    def test_resources(self):
        created = self.simulate()
        pods = [
            o["spec"]
            for o in created
            if o["kind"] == "Pod" and o["metadata"]["name"] in k3s.USERS
        ]
        self.assertEqual(
            [p["nodeSelector"]["kubernetes.io/hostname"] for p in pods],
            ["first", "second", "second", "first"],
        )
        homes = []
        for p in pods:
            self.assertFalse(p["automountServiceAccountToken"])
            home, project, shared = [v["persistentVolumeClaim"] for v in p["volumes"]]
            homes.append(home["claimName"])
            self.assertTrue(shared["readOnly"])
            self.assertEqual(project["claimName"], "project-storage")
            compile(p["containers"][0]["args"][2], "probe", "exec")
        self.assertNotEqual(homes[0], homes[1])
        self.assertEqual(homes[:2], homes[2:])


if __name__ == "__main__":
    unittest.main()
