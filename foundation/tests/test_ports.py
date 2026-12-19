import importlib.util
from pathlib import Path
from unittest import TestCase, mock

path = Path(__file__).parents[1] / "ansible/playbooks/preflight/ports.py"
spec = importlib.util.spec_from_file_location("ports", path)
ports = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ports)


class TestPorts(TestCase):
    def test_docker_ports(self):
        rows = ("git 80/tcp, 443/tcp, 127.0.0.1:8443->443/tcp\n"
                "udp 0.0.0.0:443->443/udp\n"
                "proxy [::]:443->8443/tcp, 0.0.0.0:79-81->79-81/tcp")
        self.assertEqual(list(ports.published(rows)), [
            "Docker proxy publishes TCP 443", "Docker proxy publishes TCP 80"])

    @mock.patch.object(ports.pathlib.Path, "exists", return_value=False)
    def test_listeners(self, _):
        for n, port in enumerate(ports.PORTS):
            responses = [""] * 3
            responses[n] = "LISTEN"
            with mock.patch.object(ports, "read", side_effect=responses):
                with self.assertRaisesRegex(RuntimeError, str(port)):
                    ports.check()
        with mock.patch.object(ports, "read", return_value=""):
            ports.check()

    @mock.patch.object(ports.pathlib.Path, "exists", return_value=True)
    def test_docker_without_listener(self, _):
        with mock.patch.object(ports, "read", side_effect=["", "", "", "active", "edge 0.0.0.0:80->80/tcp"]):
            with self.assertRaisesRegex(RuntimeError, "Docker edge"):
                ports.check()
