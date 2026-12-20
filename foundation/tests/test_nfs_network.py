import importlib.util
import unittest
from pathlib import Path
from unittest.mock import patch

spec = importlib.util.spec_from_file_location(
    "network", Path(__file__).resolve().parents[1] / "ansible/roles/storage/files/nfs_network.py")
network = importlib.util.module_from_spec(spec)
spec.loader.exec_module(network)
CFG = dict(backend="managed-nfs", server="10.0.0.1", clients=["10.0.0.1", "10.0.0.2"])


class NetworkTests(unittest.TestCase):
    def test_route(self):
        cfg = dict(CFG, node_sources={"worker": "10.0.0.2"})
        with patch.object(network, "output", return_value="10.0.0.1 dev eth0 src 10.0.0.2"):
            network.route(cfg, "worker")
        with patch.object(network, "output", return_value="10.0.0.1 dev eth0 src 10.0.0.3"):
            with self.assertRaisesRegex(ValueError, "Unexpected"):
                network.route(cfg, "worker")

    def test_prefix_and_repeat(self):
        lines = ["Anywhere  ALLOW  10.0.0.9"]
        calls = []

        def ufw(*args):
            self.assertEqual(args[:3], ("ufw", "insert", "1"))
            self.assertEqual(args[-4:], ("port", "2049", "comment", network.TAG))
            src = args[args.index("from") + 1]
            lines.insert(0, "10.0.0.1 2049/tcp   {}   {} # {}".format(
                args[3].upper(), "Anywhere" if src == "any" else src, network.TAG))
            calls.append(args[3])

        with patch.object(network, "rules", side_effect=lambda:list(lines)), patch.object(network, "output", ufw):
            with self.assertRaises(ValueError):
                network.firewall(CFG, False)
            self.assertFalse(calls)
            network.firewall(CFG, True)
            network.firewall(CFG, True)
            self.assertEqual(calls, ["deny", "allow"])
            self.assertEqual(lines[-1], "Anywhere  ALLOW  10.0.0.9")
            with self.assertRaisesRegex(ValueError, "stale"):
                network.firewall(dict(CFG, clients=[CFG["server"]]), True)

    def test_external_firewall_no_mutation(self):
        with patch.object(network, "output") as cmd:
            network.firewall(dict(CFG, firewall="external"), False)
            with self.assertRaises(ValueError):
                network.firewall(dict(CFG, firewall="external"), True)
            cmd.assert_not_called()

    def test_no_open_public_peers(self):
        with self.assertRaises(ValueError):
            network.policy(dict(CFG, clients=["8.8.8.8"]))

    def test_listener(self):
        with patch.object(network, "output", return_value="tcp LISTEN 0 64 10.0.0.1:2049 0.0.0.0:*"):
            with patch.object(Path, "read_text", return_value="-2 -3 +4 -4.0 +4.1 +4.2"):
                network.verify(CFG)
            with patch.object(Path, "read_text", return_value="+3 +4 +4.1"):
                with self.assertRaises(ValueError):
                    network.verify(CFG)
        with patch.object(network, "output", return_value="tcp LISTEN 0 64 0.0.0.0:2049 0.0.0.0:*"):
            with patch.object(Path, "read_text", return_value="-3 +4 -4.0 +4.1"):
                with self.assertRaises(ValueError):
                    network.verify(CFG)

    def test_implicit_v40_recovery_only_before_export(self):
        command = "ExecStart=/usr/sbin/rpc.nfsd -H 10.0.0.1 -N 2 -N 3 -N 4.0 -V 4.1 --no-udp"
        versions = "-2 -3 +4 +4.1 +4.2"
        with patch.object(network, "output", return_value="tcp LISTEN 0 64 10.0.0.1:2049 0.0.0.0:*"):
            with patch.object(Path, "read_text", return_value=versions):
                with self.assertRaisesRegex(ValueError, "active NFS versions"):
                    network.verify(CFG)
                with self.assertRaisesRegex(ValueError, "ownership"):
                    network.verify(CFG, unpublished=True)
            with patch.object(Path, "read_text", side_effect=[versions, command]), patch("builtins.print") as msg:
                network.verify(CFG, unpublished=True)
                msg.assert_called_once_with("RESTART_UNPUBLISHED_NFS")
