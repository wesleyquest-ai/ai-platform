"""Exercise both Ansible branches without using the host package manager."""
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import yaml


class StoragePackageTests(unittest.TestCase):
    def test_check_and_install(self):
        tasks = Path(__file__).resolve().parents[1] / "ansible/roles/storage/tasks/packages.yaml"
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            stub = root / "apt-get"
            stub.write_text('#!/bin/sh\necho "$@" >> "$APT_TEST_LOG"\nexit "${APT_TEST_RC:-0}"\n')
            stub.chmod(0o755)
            log = root / "calls"
            play = root / "test.yaml"
            play.write_text(yaml.safe_dump([{
                "hosts": "localhost", "gather_facts": False,
                "environment": {"PATH": tmp, "APT_TEST_LOG": str(log), "APT_TEST_RC": "{{ result }}"},
                "vars": {"storage_packages": ["nfs-common"], "ansible_python_interpreter": sys.executable},
                "tasks": [{"ansible.builtin.include_tasks": str(tasks)}],
            }]))
            for check, result in [(True, 0), (True, 100), (False, 0)]:
                log.write_text("")
                cmd = ["ansible-playbook", "-i", "localhost,", "-c", "local", str(play),
                       "-e", f"result={result}"]
                run = subprocess.run(cmd + (["--check"] if check else []), cwd=tmp,
                                     capture_output=True, text=True)
                self.assertEqual(run.returncode == 0, result == 0, run.stdout + run.stderr)
                args, = log.read_text().splitlines()
                self.assertEqual("--simulate" in args, check)
                self.assertEqual("--assume-yes" in args, not check)
                self.assertIn("--no-remove", args)
                self.assertTrue(args.endswith("install nfs-common"))
