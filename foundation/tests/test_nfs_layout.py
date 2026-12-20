import json
import runpy
import unittest
from pathlib import Path
from unittest.mock import patch

from jinja2 import Environment
from ansible.plugins.filter.core import regex_replace

role = Path(__file__).resolve().parents[1] / "ansible/roles/storage"
layout = runpy.run_path(str(role / "files/nfs_layout.py"))
cfg = dict(cluster="onprem", rootPath="/srv/ai-platform", mount="/", minFreeGi=10,
           projects=["project-a", "project-b"], clients=["192.0.2.10", "192.0.2.11"])


class LayoutTests(unittest.TestCase):
    def test_exports(self):
        env = Environment(trim_blocks=True)
        env.filters["regex_replace"] = regex_replace
        template = env.from_string((role / "templates/nfs.exports.j2").read_text())
        lines = [line for line in template.render(platform_nfs=cfg).splitlines() if line.startswith("/")]
        self.assertEqual(len(lines), 4)
        for line in lines:
            path, *clients = line.split()
            self.assertTrue(path.startswith("/srv/ai-platform/onprem/"))
            self.assertEqual(len(clients), 2)
            for address, spec in zip(cfg["clients"], clients):
                self.assertTrue(spec.startswith(address + ("(ro," if path.endswith("/shared") else "(rw,")))
                self.assertIn("secure,subtree_check,all_squash", spec)
                self.assertNotIn("no_root_squash", spec)

    def test_mount_fallback_blocked(self):
        result = json.dumps({"filesystems": [{"target": "/", "fstype": "ext4", "options": "rw"}]})
        with patch("subprocess.check_output", return_value=result), self.assertRaises(ValueError):
            layout["check_mount"](Path("/"), dict(cfg, mount="/data"))

    def test_mounted_disk_identity(self):
        info = dict(target="/data", fstype="ext4", options="rw", uuid="1111-2222")
        expected = dict(cfg, mount="/data", uuid="1111-2222", filesystem="ext4", minFreeGi=1)
        with patch("subprocess.check_output", return_value=json.dumps({"filesystems": [info]})):
            layout["check_mount"](Path("/data/platform"), expected)
            with self.assertRaisesRegex(ValueError, "UUID changed"):
                layout["check_mount"](Path("/data/platform"), dict(expected, uuid="abcd"))
        info["target"] = "/"
        with patch("subprocess.check_output", return_value=json.dumps({"filesystems": [info]})):
            with self.assertRaisesRegex(ValueError, "mounted disk"):
                layout["discover"](Path("/data/platform"))


class MountSourceTests(unittest.TestCase):
    def test_source_and_loss(self):
        root = Path("/mnt/nas/platform")
        info = dict(target="/mnt/nas", fstype="nfs4", options="rw", source="nas.example:/pool")
        with patch("subprocess.check_output", return_value=json.dumps({"filesystems": [info]})):
            found = layout["discover"](root)
            self.assertEqual(found["rootPath"], "/pool/platform")
            layout["check_source"](found)
        for change in [dict(source="other:/pool"), dict(target="/", fstype="ext4"),
                       dict(fstype="cifs"), dict(options="ro"), dict(source="nas:/pool[/bind]")]:
            with patch("subprocess.check_output", return_value=json.dumps({"filesystems": [dict(info, **change)]})):
                with self.assertRaises(ValueError):
                    layout["check_source"](found)
