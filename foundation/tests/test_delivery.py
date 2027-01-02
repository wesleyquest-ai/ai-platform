"""External delivery uses existing, independently scoped credentials."""
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

with patch.object(sys, "path", [str(Path(__file__).parents[1] / "installer/local"), *sys.path]):
    import delivery


class DeliveryTests(unittest.TestCase):
    def setUp(self):
        self.auth = dict(git_user="reader", git_token="read", writer_token="write",
                         registry_user="puller", registry_token="pull")
        self.cfg = dict(writerSecret="writer", pullSecret="pull")

    def objects(self):
        return list(delivery.resources(self.cfg, "https://git.example.org/group/gitops.git",
                                       "registry.example.org", self.auth, "public CA"))

    def test_registration_scopes(self):
        reader, writer, pull, argo, portal = self.objects()
        self.assertEqual(reader["data"]["password"], delivery.encode("read"))
        self.assertEqual(writer["data"], {"token": delivery.encode("write")})
        self.assertEqual(pull["type"], "kubernetes.io/dockerconfigjson")
        self.assertEqual(argo["data"], {"git.example.org": "public CA"})
        self.assertEqual(portal["metadata"]["namespace"], "portal")
        with patch.object(delivery, "get", side_effect=self.objects()):
            self.assertEqual(list(delivery.changes(self.objects(), False)), [])

    def test_rotation_preserves_other_hosts_and_resource_version(self):
        *_, current, _ = self.objects()
        current["data"]["other"] = "unchanged"
        current["data"]["git.example.org"] = "previous"
        current["metadata"]["resourceVersion"] = "42"
        with patch.object(delivery, "get", return_value=current):
            with self.assertRaisesRegex(ValueError, "--rotate"):
                list(delivery.changes([self.objects()[3]], False))
            (action, result), = delivery.changes([self.objects()[3]], True)
        self.assertEqual(action, "replace")
        self.assertEqual(result["metadata"]["resourceVersion"], "42")
        self.assertEqual(result["data"], {"git.example.org": "public CA", "other": "unchanged"})

    def test_rotation_cannot_switch_repository(self):
        reader = self.objects()[0]
        reader["data"]["url"] = delivery.encode("https://github.com/another/repo.git")
        with patch.object(delivery, "get", return_value=reader), self.assertRaisesRegex(ValueError, "migration"):
            list(delivery.changes([self.objects()[0]], True))

    def test_private_file_required(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "credentials.yaml"
            path.write_text(json.dumps(self.auth))
            with patch.dict(os.environ, PLATFORM_DELIVERY_CREDENTIALS=str(path)):
                path.chmod(0o644)
                with self.assertRaisesRegex(ValueError, "0600"):
                    delivery.credentials()
                path.chmod(0o600)
                self.assertEqual(delivery.credentials(), self.auth)
                path.write_text("{}")
                with self.assertRaisesRegex(ValueError, "credentials fields"):
                    delivery.credentials()

    def test_verify_requires_configured_repository_and_healthy_rollouts(self):
        url = "https://github.com/team/gitops.git"
        app = {"spec": {"source": {"repoURL": url}},
               "status": {"sync": {"status": "Synced"}, "health": {"status": "Healthy"}}}
        with patch.object(delivery, "get", return_value=app), patch.object(delivery, "kubectl") as kube:
            delivery.verify_portal(url)
            self.assertEqual(kube.call_count, 2)
            with self.assertRaises(ValueError):
                delivery.verify_portal("https://git.example.org/team/gitops.git")
            app["status"]["sync"]["status"] = "OutOfSync"
            with self.assertRaises(ValueError):
                delivery.verify_portal(url)
