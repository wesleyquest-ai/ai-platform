"""Exercise the installer CLI without Docker, SSH, or a cluster."""
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import unittest

installer = Path(__file__).resolve().parents[1] / "installer"


class InstallerTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.env = dict(os.environ, PLATFORM_SITE=tmp.name, PLATFORM_GITOPS=tmp.name,
                        RUNTIME="fake-runtime", PATH=tmp.name + ":" + os.environ["PATH"],
                        SSH_AUTH_SOCK=str(self.root / "socket"), HOME=tmp.name)
        self.env.pop("PLATFORM_INGRESS_IP", None)
        self.env.pop("PLATFORM_CA_CERT", None)
        self.domain = self.root / "clusters/onprem/domain.txt"
        self.domain.parent.mkdir(parents=True)
        (self.domain.parent / "installer-api").write_text("4")
        scripts = self.domain.parent / "scripts"
        scripts.mkdir()
        (scripts / "verification").mkdir()
        for name in ("verification/verify-platform.py", "bootstrap.sh"):
            (scripts / name).write_text("# fixture")
        self.domain.write_text("site.example.org\n")
        self.stub("fake-runtime", 'printf "%s\\n" "$@"')
        self.stub("id", "echo 1000")
        agent = socket.socket(socket.AF_UNIX)
        self.addCleanup(agent.close)
        agent.bind(self.env["SSH_AUTH_SOCK"])

    def stub(self, name, body):
        path = self.root / name
        path.write_text("#!/bin/bash\n" + body + "\n")
        path.chmod(0o700)

    def cli(self, *args):
        return subprocess.check_output([installer / "cli.sh", *args], env=self.env, text=True)

    def test_checkout_modes(self):
        cli = installer.parents[1] / "platform-installer"
        remote = subprocess.check_output([cli, "--remote", "verify"], env=self.env, text=True)
        self.assertIn("kubeconfig,readonly", remote)
        self.assertIn("kubeconfig,readonly", self.cli("verify"))
        self.stub("uv", 'while [[ $1 != bash ]]; do shift; done; exec "$@"')
        self.stub("ansible-inventory", """echo '{"_meta":{"hostvars":{"first":{"ansible_connection":"local"},
            "worker":{"ansible_user":"test"}}},"k3s_servers":{"hosts":["first"]},
            "k3s_agents":{"hosts":["worker"]}}'""")
        self.stub("ansible-playbook", 'echo "$@"')
        inv = self.root / "hosts.yaml"
        inv.write_text("fixture")
        self.env["PLATFORM_INVENTORY"] = str(inv)
        default = subprocess.check_output([cli, "preflight"], env=self.env, text=True)
        explicit = subprocess.check_output([cli, "--local", "preflight"], env=self.env, text=True)
        self.assertEqual(default, explicit)
        self.assertIn("-K ansible/playbooks/preflight.yaml", default)
        dry = self.cli("--local", "install", "--check", "--no-become-pass")
        self.assertEqual(dry.count("--check"), 2)
        self.assertNotIn("-K", dry)
        self.assertNotIn("join-agents", dry)
        install = self.cli("--local", "install")
        self.assertIn("join-agents", install)
        self.assertNotIn("install-k3s", self.cli("--local", "node", "add"))
        with self.assertRaises(subprocess.CalledProcessError):
            self.cli("--local", "access", "test")
        self.stub("ansible-inventory", """echo '{"_meta":{"hostvars":{"first":{"ansible_connection":"ssh"}}},
            "k3s_servers":{"hosts":["first"]}}'""")
        with self.assertRaises(subprocess.CalledProcessError):
            self.cli("--local", "install")

    def test_revision_diagnostics(self):
        (self.root / ".git").mkdir()
        self.stub("git", """if [[ $3 == describe ]]; then
    echo 'cannot inspect worktree' >&2
    exit 1
fi
[[ $3 == rev-parse ]] || exit 1
echo abc1234""")
        result = subprocess.run([installer / "cli.sh", "version"],
                                env=self.env, text=True, capture_output=True, check=True)
        self.assertIn("cannot inspect worktree", result.stderr)
        self.assertIn("GitOps abc1234 (working tree unknown)", result.stdout)
        self.stub("git", "exit 1")
        self.assertIn("GitOps unavailable", self.cli("version"))
        (self.root / ".git").rmdir()
        self.assertIn("GitOps unversioned", self.cli("version"))

    def test_version_and_mismatch(self):
        self.assertIn("Compatibility PASS", self.cli("version"))
        self.assertNotIn("ca.crt", self.cli("status"))
        (self.domain.parent / "installer-api").write_text("99")
        for cmd in ("version", "install", "bootstrap", "status"):
            with self.assertRaises(subprocess.CalledProcessError):
                self.cli(cmd)

    def test_incomplete_checkout(self):
        (self.domain.parent / "scripts/bootstrap.sh").unlink()
        with self.assertRaises(subprocess.CalledProcessError):
            self.cli("version")

    def test_init(self):
        inv = self.root / "hosts.local.yaml"
        cli = installer.parents[1] / "platform-installer"
        self.env["PLATFORM_INVENTORY"] = str(inv)

        def init(answers):
            return subprocess.run([cli, "init"], input=answers, env=self.env,
                                  capture_output=True, text=True)

        for invalid in ("Bad_node", "node-"):
            self.assertNotEqual(init("\n" + invalid + "\n\n").returncode, 0)
        self.assertNotEqual(init("\nnode-1\n999.1.1.1\n").returncode, 0)
        self.assertFalse(inv.exists())
        result = init("\nnode-1\n192.0.2.1\n")
        self.assertEqual(result.returncode, 0, result.stderr)
        original = inv.read_text()
        self.assertIn("node-1:", original)
        self.assertIn("ansible_connection: local", original)
        self.assertNotIn("k3s_agents", original)
        self.assertEqual(inv.stat().st_mode & 0o777, 0o600)
        self.assertNotEqual(init("").returncode, 0)
        self.assertEqual(original, inv.read_text())
        del self.env["PLATFORM_GITOPS"]
        self.assertIn("Compatibility PASS", self.cli("--local", "version"))
        scripts = self.domain.parent / "scripts"
        (scripts / "verification/verify-platform.py").write_text("import os; print(os.environ['PLATFORM_SERVICE_IP'])")
        self.assertEqual(self.cli("--local", "verify", "dns").strip(), "192.0.2.1")
        self.env["PLATFORM_INGRESS_IP"] = "192.0.2.2"
        self.assertEqual(self.cli("--local", "verify", "dns").strip(), "192.0.2.2")

    def test_coder_check_only(self):
        args = self.cli("coder", "--check")
        self.assertIn("verify\ncoder-preflight", args)
        self.assertNotIn("ca.key", args)
        self.assertNotIn("SSH_AUTH_SOCK", args)
        with self.assertRaises(subprocess.CalledProcessError):
            self.cli("coder")

    def test_local_coder_preflight(self):
        inv = self.root / "inventory.yaml"
        inv.write_text(f"# installer-gitops: {self.root}\n# installer-ip: 192.0.2.5\n")
        self.env.update(PLATFORM_INVENTORY=str(inv))
        self.stub("uv", 'while [[ $1 != bash ]]; do shift; done; exec "$@"')
        self.stub("sudo", "exit 0")
        self.stub("ansible-inventory", """echo '{"_meta":{"hostvars":{"first":{"ansible_connection":"local"}}},
            "k3s_servers":{"hosts":["first"]}}'""")
        scripts = self.domain.parent / "scripts"
        (scripts / "bootstrap.sh").write_text('echo "$@ $PLATFORM_SERVICE_IP"')
        check = scripts / "verification/verify-platform.py"
        check.write_text("import sys; print(*sys.argv)")
        for step in ("prepare", "deploy"):
            output = self.cli("--local", "coder", "--" + step)
            self.assertIn("--stage coder-preflight --node first", output)
            self.assertIn("--local coder-" + step + " 192.0.2.5", output)
        check.write_text("raise SystemExit(1)")
        with self.assertRaises(subprocess.CalledProcessError):
            self.cli("--local", "coder", "--deploy")

    def test_coder_install(self):
        self.env["PLATFORM_INGRESS_IP"] = "192.0.2.10"
        for option in ("prepare", "deploy", "activate"):
            args = self.cli("coder", "--" + option)
            self.assertIn("coder-" + option, args)
            self.assertIn("coder.site.example.org", args)
            self.assertIn("kubeconfig,readonly", args)
            self.assertNotIn("SSH_AUTH_SOCK", args)
            self.assertEqual("dst=/pki/ca,readonly" in args, option == "prepare")
        with self.assertRaises(subprocess.CalledProcessError):
            self.cli("coder", "--prepare", "--deploy")

    def test_connect(self):
        values = self.root / "platform/workspace/coder/values-common.yaml"
        values.parent.mkdir(parents=True)
        digest = "sha256:" + "a" * 64
        values.write_text("coder:\n  image:\n    digest: " + digest + "\n")
        image = "registry.test/team/python@" + digest
        args = self.cli("coder", "--connect", "project-team", image, "pull-secret")
        self.assertIn("dst=/opt/coder,readonly", args)
        self.assertIn("coder-connect\nproject-team\n" + image + "\npull-secret", args)
        self.assertNotIn("SSH_AUTH_SOCK", args)
        for key, ref in (("team", image), ("project-team", "cpu:latest")):
            with self.assertRaises(subprocess.CalledProcessError):
                self.cli("coder", "--connect", key, ref)

    def test_storage_modes(self):
        settings = self.domain.parent / "storage.yaml"
        settings.write_text("storage:\n  workspace:\n    storageClass: local-path\n  database:\n    storageClass: local-path\n")
        for step in ("--check", "--configure-firewall", "--install"):
            args = self.cli("storage", step)
            self.assertIn("kubeconfig,readonly", args)
            self.assertIn("SSH_AUTH_SOCK", args)
            self.assertNotIn("dst=/pki", args)
            self.assertIn("workspace:\n    storageClass: " + ("nfs-workspace" if step == "--install" else "local-path"),
                          settings.read_text())
            self.assertIn("database:\n    storageClass: local-path", settings.read_text())
        verify = self.cli("verify", "storage")
        self.assertNotIn("SSH_AUTH_SOCK", verify)
        self.assertNotIn("dst=/pki", verify)
        with self.assertRaises(subprocess.CalledProcessError):
            self.cli("storage", "--delete")

    def test_mounts(self):
        install = self.cli("install")
        self.assertIn("known_hosts", install)
        self.assertIn("SSH_AUTH_SOCK", install)
        self.assertNotIn("kubeconfig", install)
        self.assertNotIn("/pki", install)
        verify = self.cli("verify")
        self.assertIn("kubeconfig,readonly", verify)
        self.assertIn("ca.crt,readonly", verify)
        self.assertNotIn("SSH_AUTH_SOCK", verify)
        self.assertNotIn("ca.key", verify)
        for command in (install, verify, self.cli("access", "server"), self.cli("bootstrap")):
            self.assertNotIn("docker.sock", command)
            self.assertIn("--read-only", command)
            self.assertNotIn("--privileged", command)

    def test_service_mapping(self):
        self.assertNotIn("--add-host", self.cli("verify", "dns"))
        (self.root / "ingress-ip.txt").write_text("192.0.2.1\n")
        self.assertIn("portal.site.example.org:192.0.2.1", self.cli("bootstrap"))
        self.env["PLATFORM_INGRESS_IP"] = "192.0.2.2"
        self.assertNotIn("--add-host", self.cli("preflight"))
        for stage in ("dns", "https", "platform", "coder"):
            args = self.cli("verify", stage)
            self.assertEqual(args.count("--add-host"), 6)
            for service in ("argocd", "grafana", "auth", "auth-admin", "portal", "coder"):
                self.assertIn(service + ".site.example.org:192.0.2.2", args)
            if stage in ("dns", "https"):
                for private in ("inventory.yaml", "kubeconfig", "ca.key", "SSH_AUTH_SOCK"):
                    self.assertNotIn(private, args)
                self.assertEqual("ca.crt,readonly" in args, stage == "https")

    def test_invalid_mapping(self):
        for address in ("", "999.1.2.3", "1.2.3.4:443", "1.2.3.4\n--privileged", "01.2.3.4"):
            self.env["PLATFORM_INGRESS_IP"] = address
            with self.assertRaises(subprocess.CalledProcessError):
                self.cli("verify", "dns")
        self.env["PLATFORM_INGRESS_IP"] = "192.0.2.2"
        for name in ("", "site..org", "site.test\nother.test", "https://site.test"):
            self.domain.write_text(name)
            with self.assertRaises(subprocess.CalledProcessError):
                self.cli("verify", "dns")

    def test_remote_only(self):
        # Replace the container's fixed working directory in this isolated fixture.
        path = self.root / "entry"
        path.write_text((installer / "run.sh").read_text().replace("cd /opt/platform", 'cd "$HOME"'))
        self.stub("ansible-playbook", 'echo "$@"')
        for connection in ("local", "ssh"):
            self.stub("ansible-inventory", """echo '{"_meta":{"hostvars":{"server":{"ansible_user":"test",
                "ansible_connection":"%s"},"worker":{"ansible_user":"test"}}},
                "k3s_servers":{"hosts":["server"]},"k3s_agents":{"hosts":["worker"]}}'""" % connection)
            proc = subprocess.run(["bash", path, "install", "--ask-become-pass"],
                                  env=self.env, text=True, capture_output=True)
            if connection == "local":
                self.assertNotEqual(proc.returncode, 0)
                self.assertNotIn("install-k3s.yaml", proc.stdout)
            else:
                self.assertEqual(proc.returncode, 0, proc.stderr)
                self.assertEqual([line.split("/")[-1] for line in proc.stdout.splitlines()],
                                 ["preflight.yaml", "install-k3s.yaml", "join-agents.yaml"])
                self.assertEqual(proc.stdout.count("-K"), 3)
