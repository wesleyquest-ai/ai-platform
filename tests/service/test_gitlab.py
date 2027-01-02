"""Test GitLab development publication without network or registry credentials."""

import hashlib
import importlib.util
import unittest
from email.message import Message
from pathlib import Path
from unittest.mock import MagicMock, patch

path = Path(__file__).parents[2] / "templates/fastapi/tests/publish_dev.py"
spec = importlib.util.spec_from_file_location("publish_dev", path)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class GitLabPublication(unittest.TestCase):
    def setUp(self):
        self.tip = "a" * 40
        self.digest = "sha256:" + hashlib.sha256(b"manifest").hexdigest()
        self.env = dict(CI_SERVER_URL="https://git.example.org", CI_PROJECT_PATH="group/app",
                        CI_REGISTRY="registry.example.org:5050", CI_REGISTRY_IMAGE="registry.example.org:5050/group/app",
                        CI_COMMIT_SHA=self.tip, CI_DEFAULT_BRANCH="main", CI_COMMIT_BRANCH="main",
                        CI_REGISTRY_USER="user", CI_REGISTRY_PASSWORD="job", CI_JOB_TOKEN="job",
                        SERVICE_DIGEST=self.digest)
        self.calls = []

    def request(self, req, timeout):
        self.calls.append(req)
        response = MagicMock()
        response.__enter__.return_value = response
        response.headers = Message()
        if "info/refs?" in req.full_url:
            response.headers["Content-Type"] = "application/x-git-upload-pack-advertisement"
            response.read.return_value = f"003d{self.tip} refs/heads/main\n0000".encode()
        elif "/jwt/auth?" in req.full_url:
            response.read.return_value = b'{"token":"short-lived"}'
        else:
            self.assertEqual(req.host, self.env["CI_REGISTRY"])
            self.assertEqual(req.get_header("Authorization"), "Bearer short-lived")
            response.headers["Content-Type"] = "application/vnd.oci.image.manifest.v1+json"
            response.headers["Docker-Content-Digest"] = self.digest
            response.read.return_value = b"manifest"
        return response

    def publish(self):
        with patch.object(module, "build_opener") as build:
            build.return_value.open.side_effect = self.request
            module.publish(self.env)

    def test_latest(self):
        self.publish()
        self.assertEqual([r.get_method() for r in self.calls], ["GET", "GET", "GET", "PUT"])
        self.assertTrue(self.calls[-1].full_url.endswith("/group/app/manifests/dev"))
        self.assertEqual(self.calls[-1].data, b"manifest")

    def test_superseded_commit(self):
        self.tip = "b" * 40
        self.publish()
        self.assertEqual(len(self.calls), 1)

    def test_replaced_tag(self):
        self.env["SERVICE_DIGEST"] = "sha256:" + "1" * 64
        with self.assertRaisesRegex(SystemExit, "digest"):
            self.publish()
        self.assertNotIn("PUT", [r.get_method() for r in self.calls])
