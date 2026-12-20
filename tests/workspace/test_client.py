"""ForwardAuth failure must produce a response without reaching the workspace."""

import json
import subprocess
import sys
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer

from verify import CLIENT


class TestClient(unittest.TestCase):
    def probe(self, status, *, delay=0, backend=False):
        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                if status is None:
                    return
                time.sleep(delay)
                self.send_response(status)
                if backend:
                    self.send_header("X-Workspace-Probe", "reached")
                self.end_headers()

            def log_message(self, *args):
                pass

        with HTTPServer(("127.0.0.1", 0), Handler) as server:
            thread = threading.Thread(target=server.handle_request, daemon=True)
            thread.start()
            result = subprocess.run(
                [sys.executable, "-c", CLIENT, "127.0.0.1", str(server.server_port)],
                input=json.dumps([["bob", "test", 500, ""]]),
                text=True,
                capture_output=True,
                timeout=6,
                check=False,
            )
            thread.join(timeout=1)
            return result

    def test_slow_gateway_error(self):
        result = self.probe(500, delay=2.2)
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_failures(self):
        for status, backend, reason in [
            (500, True, "backend reached"),
            (200, False, "unexpected access"),
            (503, False, "HTTP 503"),
            (None, False, "RemoteDisconnected"),
        ]:
            with self.subTest(status=status):
                result = self.probe(status, backend=backend)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(reason, result.stderr)


if __name__ == "__main__":
    unittest.main()
