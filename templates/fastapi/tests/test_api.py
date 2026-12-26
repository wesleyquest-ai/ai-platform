"""Black-box checks for the running service, also usable without Docker."""

import json
import time
import unittest
from urllib.error import HTTPError, URLError
from urllib.request import urlopen


def get(path):
    with urlopen("http://127.0.0.1:8000" + path, timeout=2) as response:
        return response.status, json.load(response)


class ServiceTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        for _ in range(40):
            try:
                get("/health")
                return
            except (HTTPError, URLError, TimeoutError):
                time.sleep(0.25)
        raise RuntimeError("Service did not become ready on port 8000")

    def test_health(self):
        self.assertEqual(get("/health"), (200, {"status": "ok"}))

    def test_root(self):
        status, body = get("/")
        self.assertEqual(status, 200)
        self.assertTrue(body["message"])


if __name__ == "__main__":
    unittest.main()
