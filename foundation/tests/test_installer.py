"""Exercise the installer CLI without Docker, SSH, or a cluster."""
import os
from pathlib import Path
import shutil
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
        self.env["PLATFORM_INVENTORY"] = str(self.root / "hosts.local.yaml")
        self.env.pop("PLATFORM_INGRESS_IP", None)
        self.env.pop("PLATFORM_CA_CERT", None)
        self.domain = self.root / "clusters/main/config/domain.txt"
        self.domain.parent.mkdir(parents=True)
        (self.domain.parents[1] / "installer-api").write_text("12")
        scripts = self.domain.parents[1] / "scripts"
        scripts.mkdir()
        (scripts / "verification").mkdir()
        for name in ("verification/verify_platform.py", "bootstrap.sh"):
            (scripts / name).write_text("# fixture")
        self.domain.write_text("site.example.org\n")
        self.stub("fake-runtime", 'if [[ $1 == image ]]; then echo "sha256:' + "a"*64 +
                  ' 12 1"; else printf "%s\\n" "$@"; fi')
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

    def test_delivery_mounts_only_selected_inputs(self):
        for key in ("PLATFORM_DELIVERY_CA", "PLATFORM_DELIVERY_CREDENTIALS"):
            path = self.root / key
            path.write_text("private fixture")
            self.env[key] = str(path)
        check = self.cli("delivery", "--check")
        self.assertNotIn("kubeconfig", check)
        self.assertNotIn("/agent", check)
        self.assertNotIn("private fixture", check)
        self.assertIn("dst=/site/PLATFORM_DELIVERY_CREDENTIALS,readonly", check)
        self.assertIn("dst=/site/PLATFORM_DELIVERY_CA,readonly", check)
        self.assertIn("SSH_AUTH_SOCK=/agent", self.cli("delivery", "--apply"))
        self.assertIn("--ask-become-pass", self.cli("delivery", "--apply", "--ask-become-pass"))
        with self.assertRaises(subprocess.CalledProcessError):
            self.cli("delivery", "--verify", "--ask-become-pass")
        self.assertNotIn("PLATFORM_DELIVERY_CREDENTIALS", self.cli("repo"))

    def test_legacy_image_does_not_receive_credentials(self):
        self.stub("fake-runtime", 'if [[ $1 == image ]]; then echo "sha256:' + "a"*64 +
                  ' 12"; else touch "$HOME/unexpected"; fi')
        self.assertIn("rebuild", self.cli("version"))
        with self.assertRaises(subprocess.CalledProcessError):
            self.cli("delivery", "--apply")
        self.assertFalse((self.root / "unexpected").exists())

    def test_remote_diagnostics_cleanup(self):
        self.env["TMPDIR"] = str(self.root)
        (self.root / "inventory.yaml.settings.local.yaml").write_text("fixture")
        files = set(self.root.iterdir())
        self.cli("doctor")
        self.assertEqual(set(self.root.iterdir()), files)
        self.stub("fake-runtime", 'if [[ $1 == image ]]; then echo "sha256:' + "a"*64 +
                  ' 12 1"; else exit 1; fi')
        with self.assertRaises(subprocess.CalledProcessError):
            self.cli("plan")
        self.assertEqual(set(self.root.iterdir()), files)

    def test_registry_contract(self):
        cases = installer.parents[1] / "tests/ci/registry-cases.txt"
        sys_path = str(installer / "local")
        import sys
        from unittest.mock import patch
        with patch.object(sys, "path", [sys_path, *sys.path]):
            import settings
            for case in cases.read_text().splitlines():
                expected, prefix = case.split()
                self.domain.with_name("delivery.yaml").write_text(
                    f"provider: github\norigin: https://github.com\nportalImages: {prefix}\n")
                with self.subTest(prefix=prefix):
                    if expected == "ok":
                        self.assertEqual(settings.delivery(self.domain.parents[1])[2], prefix.split("/")[0])
                    else:
                        with self.assertRaises(ValueError):
                            settings.delivery(self.domain.parents[1])

    def test_remote_image_contract(self):
        self.assertIn("sha256:" + "a"*64, self.cli("status"))
        for label in ("11", "<no value>", ""):
            self.stub("fake-runtime", 'if [[ $1 == image ]]; then echo "sha256:' + "a"*64 +
                      ' ' + label + '"; else touch "$HOME/unexpected"; fi')
            for command in ("version", "preflight", "status"):
                with self.assertRaises(subprocess.CalledProcessError):
                    self.cli(command)
            self.assertFalse((self.root / "unexpected").exists())

    def test_local_offline_requires_settings(self):
        self.env["PLATFORM_INSTALLATION_MODE"] = "offline"
        result = subprocess.run([installer / "cli.sh", "--local", "preflight"], env=self.env,
                                text=True, capture_output=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Local offline mode requires", result.stderr)

    def test_remote_offline(self):
        self.env["PLATFORM_INSTALLATION_MODE"] = "offline"
        with self.assertRaises(subprocess.CalledProcessError):
            self.cli("preflight")
        (self.root / "inventory.yaml.settings.local.yaml").write_text("fixture")
        self.domain.with_name("tls.yaml").write_text("provider: internal_ca")
        self.stub("fake-runtime", 'if [[ $1 == image ]]; then echo "sha256:' + "b"*64 + """ 12"
elif [[ ${!#} == resolve ]]; then
    [[ " $* " == *" --network none "* && "$*" == *"inventory.yaml.settings.local.yaml,readonly"* ]] || exit 2
    printf '%s\\n' '192.0.2.8' offline internal_ca '{"foundation_platform":{"installation_mode":"offline"}}'
else
    echo "$PLATFORM_SETTINGS_JSON"
    echo "$PLATFORM_INSTALLATION_MODE"
    echo "$@"
fi""")
        self.assertIn('"installation_mode":"offline"', self.cli("preflight"))
        bootstrap = self.cli("bootstrap")
        self.assertIn("dst=/usr/local/lib/k3s/cert-manager,readonly", bootstrap)
        self.assertIn("site.example.org:192.0.2.8", bootstrap)
        self.assertIn("--env PLATFORM_INSTALLATION_MODE", bootstrap)
        self.env["PLATFORM_INSTALLATION_MODE"] = "online"
        with self.assertRaises(subprocess.CalledProcessError):
            self.cli("preflight")

    def test_diagnostics_do_not_write(self):
        scripts = self.domain.parents[1] / "scripts"
        (scripts / "tls").mkdir()
        (scripts / "tls/managed.py").write_text("def load(): return {}")
        (scripts / "render_delivery.py").write_text("import sys; assert sys.argv[1:] == ['--check']")
        self.domain.with_name("delivery.yaml").write_text(
            "provider: github\norigin: https://github.com\nportalImages: ghcr.io/team/site\n")
        self.domain.with_name("tls.yaml").write_text("provider: internal_ca\nadminIPRestriction: false\n")
        profile = Path(self.env["PLATFORM_INVENTORY"] + ".settings.local.yaml")
        inventory = Path(self.env["PLATFORM_INVENTORY"])
        inventory.write_text("private: never-show-inventory")
        profile.write_text("access_mode: internal\ninstallation_mode: online\ndns_mode: private\n"
                           "ingress_ip: null\ngit_provider: github\nregistry_provider: ghcr\ntls_provider: internal_ca\n")
        paths = (inventory, profile, self.domain, self.domain.with_name("tls.yaml"))
        before = [path.read_bytes() for path in paths]
        for name in ("git", "helm", "kubectl", "openssl"):
            self.stub(name, "exit 1")
        self.assertNotIn("never-show-inventory", self.cli("--local", "config", "show"))
        self.assertIn("PASS", self.cli("--local", "config", "validate"))
        self.assertIn("PASS", self.cli("--local", "doctor"))
        self.assertIn("private -> hosts", self.cli("--local", "plan", "--ingress-ip", "192.0.2.10"))
        with self.assertRaises(subprocess.CalledProcessError):
            self.cli("--local", "plan", "--installation-mode", "offline")
        self.assertEqual(before, [path.read_bytes() for path in paths])

    def test_cluster_selection(self):
        self.domain.parents[1].rename(self.domain.parents[1].with_name("research-2"))
        self.env["PLATFORM_CLUSTER_ID"] = "research-2"
        self.assertIn("Compatibility PASS", self.cli("version"))
        self.assertIn("PLATFORM_CLUSTER_ID", self.cli("database"))
        for invalid in ("", "../research-2", "BAD", "bad-"):
            self.env["PLATFORM_CLUSTER_ID"] = invalid
            with self.assertRaises(subprocess.CalledProcessError):
                self.cli("version")

    def test_local_inventory_precedence(self):
        cli = self.root / "installer/cli.sh"
        cli.parent.mkdir()
        shutil.copy2(installer / "cli.sh", cli)
        env = self.env.copy()
        for name in ("PLATFORM_INVENTORY", "PLATFORM_GITOPS", "PLATFORM_CLUSTER_ID"):
            env.pop(name, None)

        def version():
            return subprocess.run([cli, "--local", "version"], env=env,
                                  text=True, capture_output=True)

        legacy = self.root / "inventories/development/hosts.local.yaml"
        legacy.parent.mkdir(parents=True)
        legacy.write_text(f"# installer-gitops: {self.root}\n")
        self.assertIn("Using legacy inventory", version().stderr)
        self.assertEqual(version().returncode, 0)
        current = self.root / "inventories/main/hosts.local.yaml"
        current.parent.mkdir()
        current.write_text(f"# installer-gitops: {self.root}\n")
        legacy.write_text("# installer-gitops: /missing\n")
        self.assertEqual(version().returncode, 0)
        env["PLATFORM_INVENTORY"] = str(legacy)
        self.assertNotEqual(version().returncode, 0)

    def test_single_portal(self):
        self.assertNotIn("portal-dev", self.cli("help"))
        with self.assertRaises(subprocess.CalledProcessError):
            self.cli("portal-dev")

    def test_tls_actions(self):
        with self.assertRaises(subprocess.CalledProcessError):
            self.cli("tls", "portal")
        with self.assertRaises(subprocess.CalledProcessError):
            self.cli("tls", "renew")
        self.domain.with_name("tls.yaml").write_text("provider: internal_ca\nadminCIDRs: [192.0.2.0/24]\n")
        for action in ("status", "renew"):
            output = self.cli("tls", action, "portal")
            self.assertIn("ca.crt,readonly", output)
            self.assertNotIn("ca.key", output)
            self.assertNotIn("intermediate.key", output)

    def test_checkout_modes(self):
        self.domain.with_name("tls.yaml").write_text("provider: existing\nadminCIDRs: [192.0.2.0/24]\n")
        cli = installer.parents[1] / "platform-installer"
        remote = subprocess.check_output([cli, "--remote", "verify"], env=self.env, text=True)
        self.assertIn("kubeconfig,readonly", remote)
        self.assertEqual(self.cli("database").splitlines()[-2:], ["/opt/platform/installer/run.sh", "database"])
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
        (self.domain.parents[1] / "installer-api").write_text("11")
        for cmd in ("version", "install", "bootstrap", "status"):
            with self.assertRaises(subprocess.CalledProcessError):
                self.cli(cmd)

    def test_incomplete_checkout(self):
        (self.domain.parents[1] / "scripts/bootstrap.sh").unlink()
        with self.assertRaises(subprocess.CalledProcessError):
            self.cli("version")

    def test_dns_plan(self):
        plan = self.cli("--local", "dns", "--plan")
        self.assertIn("Portal: https://site.example.org", plan)
        self.assertNotIn("portal.site.example.org", plan)
        self.assertNotIn("auth-admin", plan)
        self.assertNotIn("airflow", plan)
        zone = "workspace.example.org"
        preview = self.cli("--local", "dns", "--plan", "--domain", zone,
                           "--ip", "192.0.2.1", "--airflow")
        self.assertIn(f"{zone}. A 192.0.2.1", preview)
        self.assertIn(f"Portal: https://{zone}", preview)
        self.assertNotIn("portal." + zone, preview)
        self.assertEqual(preview.count("CNAME"), 6)
        self.assertNotIn(f"*.{zone}. CNAME", preview)
        self.assertNotIn(f"*.dev.{zone}. CNAME", preview)
        for label in ("auth", "airflow", "airflow.dev", "*.ws", "*.apps", "*.dev.apps"):
            self.assertIn(f"{label}.{zone}. CNAME {zone}.", preview)
        self.assertEqual(self.domain.read_text(), "site.example.org\n")
        for options in (("--check",), ("--plan", "--domain", "bad..example"),
                        ("--check", "--ip", "invalid")):
            with self.assertRaises(subprocess.CalledProcessError):
                self.cli("--local", "dns", *options)

    def test_pc_hosts(self):
        args = ("--local", "dns", "--hosts")
        with self.assertRaises(subprocess.CalledProcessError):
            self.cli(*args)
        self.env["PLATFORM_INGRESS_IP"] = "192.0.2.10"
        self.assertEqual(self.cli(*args).splitlines(), [
            "192.0.2.10 site.example.org", "192.0.2.10 auth.site.example.org"])
        zone = "lab.example.org"
        hosts = self.cli(*args, "--ip", "192.0.2.20", "--domain", zone, "--admin", "--airflow",
                         "--host", "123.ws." + zone, "--host", "api.apps." + zone,
                         "--host", "api.dev.apps." + zone, "--host", "api.apps." + zone)
        self.assertEqual(len(hosts.splitlines()), 10)
        self.assertIn("192.0.2.20 lab.example.org", hosts.splitlines())
        self.assertIn("192.0.2.20 123.ws.lab.example.org", hosts)
        with self.assertRaises(subprocess.CalledProcessError):
            self.cli(*args, "--domain", zone, "--host", "ws-123.ws." + zone)
        self.assertIn("192.0.2.20 auth-admin.lab.example.org", hosts)
        self.assertIn("192.0.2.20 airflow.dev.lab.example.org", hosts)
        self.assertNotIn("*", hosts)
        self.assertTrue(all(line.startswith("192.0.2.20 ") for line in hosts.splitlines()))
        for bad in ("*.apps.", "bad.nested.workspace.", "git.", "a.apps.other."):
            with self.assertRaises(subprocess.CalledProcessError):
                self.cli(*args, "--host", bad + "site.example.org")
        self.assertIn("argocd.site.example.org", self.cli("--local", "dns", "--hosts", "--admin"))

    def test_dns_check_ignores_installer_override(self):
        package = self.root / "dns"
        package.mkdir()
        (package / "__init__.py").touch()
        (package / "exception.py").write_text("class DNSException(Exception): pass")
        (package / "resolver.py").write_text("""
import os
from types import SimpleNamespace
from .exception import DNSException

def resolve(host, kind, lifetime):
    assert host.endswith(".") and "*" not in host and kind == "A"
    if os.getenv("FAIL") and host.startswith("auth."):
        raise DNSException("missing")
    return [SimpleNamespace(address="192.0.2.1")]
""")
        self.env.update(PYTHONPATH=str(self.root), PLATFORM_INGRESS_IP="192.0.2.2")
        args = ("--local", "dns", "--check", "--ip")
        result = self.cli(*args, "192.0.2.1")
        self.assertEqual(result.count("PASS "), 5)
        self.assertRegex(result, r"probe-[0-9a-f]+\.dev\.apps\.")
        with self.assertRaises(subprocess.CalledProcessError):
            self.cli(*args, "192.0.2.2")
        self.env["FAIL"] = "1"
        with self.assertRaises(subprocess.CalledProcessError) as failed:
            self.cli(*args, "192.0.2.1")
        self.assertIn("FAIL auth.site.example.org missing", failed.exception.output)

    def test_admin_ip_opt_out(self):
        self.domain.with_name("delivery.yaml").write_text(
            "provider: github\norigin: https://github.com\nportalImages: ghcr.io/team/portal\n")
        cmd = [installer / "cli.sh", "--local", "init", "--no-admin-ip-restriction"]
        self.assertNotEqual(subprocess.run(cmd + ["--admin-cidr", "192.0.2.1/32"],
                            env=self.env, capture_output=True).returncode, 0)
        subprocess.run(cmd, input="\nnode-1\n", env=self.env, text=True, check=True)
        tls = self.domain.with_name("tls.yaml")
        self.assertIn("adminIPRestriction: false", tls.read_text())
        self.assertIn("PASS settings", self.cli("--local", "configure", "--check"))
        tls.write_text("provider: internal_ca\nadminCIDRs: []\n")
        with self.assertRaises(subprocess.CalledProcessError):
            self.cli("--local", "configure", "--check")

    def test_reuse_site_preserves_provider(self):
        self.domain.with_name("delivery.yaml").write_text(
            "provider: github\norigin: https://github.com\nportalImages: ghcr.io/team/portal\n")
        tls = self.domain.with_name("tls.yaml")
        original = "provider: existing\nadminIPRestriction: false\nadminCIDRs: []\n"
        tls.write_text(original)
        result = subprocess.run([installer / "cli.sh", "--local", "init", "--reuse-site"],
                                input="\nnode-1\n", env=self.env, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("tls_provider: existing", result.stdout)
        self.assertEqual(tls.read_text(), original)
        self.assertIn("PASS settings", self.cli("--local", "configure", "--check"))

    def test_site_copy_requires_a_choice(self):
        self.domain.with_name("delivery.yaml").write_text(
            "provider: github\norigin: https://github.com\nportalImages: ghcr.io/team/portal\n")
        tls = self.domain.with_name("tls.yaml")
        original = "provider: internal_ca\nadminIPRestriction: false\nadminCIDRs: []\nairflow: true\n"
        tls.write_text(original)

        def init(*args):
            return subprocess.run([installer / "cli.sh", "--local", "init", *args], input="\nnode-1\n",
                                  env=self.env, capture_output=True, text=True)

        for args in [(), ("--new-site",), ("--reuse-site", "--domain", "new.example.org")]:
            self.assertNotEqual(init(*args).returncode, 0)
            self.assertEqual(tls.read_text(), original)
        result = init("--new-site", "--domain", "new.example.org", "--admin-cidr", "192.0.2.1/32")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertNotIn("false", tls.read_text())
        self.assertNotIn("airflow", tls.read_text())
        self.assertIn("192.0.2.1/32", tls.read_text())

    def test_new_site_tls(self):
        base = self.domain.parents[1]
        (base / "scripts/tls").mkdir()
        (base / "scripts/tls/managed.py").touch()
        (base / "config/delivery.yaml").write_text(
            "provider: github\norigin: https://github.com\nportalImages: ghcr.io/team/portal\n")
        command = [installer / "cli.sh", "--local", "init", "--admin-cidr"]
        def init(cidr):
            return subprocess.run(command + [cidr], input="\nnode-1\n", env=self.env,
                                  capture_output=True, text=True)
        self.assertNotEqual(init("0.0.0.0/0").returncode, 0)
        result = init("192.0.2.8/32")
        self.assertEqual(result.returncode, 0, result.stderr)
        tls = base / "config/tls.yaml"
        self.assertIn("rootDays: 3650", tls.read_text())
        self.assertIn("192.0.2.8/32", tls.read_text())
        self.assertIn("PASS settings", self.cli("--local", "configure", "--check"))
        tls.unlink()
        with self.assertRaises(subprocess.CalledProcessError):
            self.cli("--local", "configure", "--check")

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
        (self.domain.parent / "delivery.yaml").write_text(
            "provider: gitlab\norigin: https://git.example.org:8443\n"
            "portalImages: registry.example.org:5050/group/portal\n")
        result = init("\nnode-1\n192.0.2.1\n")
        self.assertIn("Git (gitlab): git.example.org / Portal Registry: registry.example.org:5050", result.stdout)
        self.assertIn("dns --hosts", result.stdout)
        self.assertIn("192.0.2.1 site.example.org", self.cli("--local", "dns", "--hosts"))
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
        scripts = self.domain.parents[1] / "scripts"
        (scripts / "verification/verify_platform.py").write_text("import os; print(os.environ['PLATFORM_SERVICE_IP'])")
        self.assertEqual(self.cli("--local", "verify", "dns").strip(), "192.0.2.1")
        self.env["PLATFORM_INGRESS_IP"] = "192.0.2.2"
        self.assertEqual(self.cli("--local", "verify", "dns").strip(), "192.0.2.2")

    def test_existing_installation_choices(self):
        inv = self.root / "inventory.yaml"
        original = f"# installer-gitops: {self.root}\n# installer-ip: 192.0.2.10\nall: {{}}\n"
        inv.write_text(original)
        self.env["PLATFORM_INVENTORY"] = str(inv)
        delivery = self.domain.with_name("delivery.yaml")
        delivery.write_text("provider: github\norigin: https://github.com\nportalImages: ghcr.io/org/src\n")
        profile = Path(str(inv) + ".settings.local.yaml")
        configure = ("--local", "configure")
        self.cli(*configure, "--access-mode", "external")
        self.assertIn("dns_mode: hosts", self.cli(*configure, "--check"))
        self.assertIn("192.0.2.10 site.example.org", self.cli("--local", "dns", "--hosts"))
        self.assertEqual(profile.stat().st_mode & 0o777, 0o600)
        saved = profile.read_bytes()
        for flags in (("--installation-mode", "offline"), ("--registry-provider", "private"),
                      ("--git-provider", "gitlab"), ("--access-mode", "unknown")):
            with self.assertRaises(subprocess.CalledProcessError):
                self.cli(*configure, *flags)
        self.assertIn("dns_mode: public", self.cli(*configure, "--check", "--dns-mode", "public"))
        self.assertEqual(profile.read_bytes(), saved)
        with self.assertRaises(subprocess.CalledProcessError):
            self.cli(*configure, "--tls-provider", "letsencrypt")
        self.cli(*configure, "--dns-mode", "public", "--tls-provider", "existing")
        with self.assertRaises(subprocess.CalledProcessError):
            self.cli("--local", "dns", "--hosts")
        with self.assertRaises(subprocess.CalledProcessError):
            self.cli("--local", "bootstrap")
        self.domain.write_text("lab.internal")
        with self.assertRaises(subprocess.CalledProcessError):
            self.cli(*configure, "--check")
        self.cli(*configure, "--dns-mode", "private", "--tls-provider", "existing")
        self.assertEqual(inv.read_text(), original)
        self.assertEqual(delivery.read_text().splitlines()[0], "provider: github")

    def test_operator_domain_switch(self):
        inv = self.root / "hosts.yaml"
        inv.write_text("all: {}\n")
        self.env["PLATFORM_INVENTORY"] = str(inv)
        self.domain.with_name("delivery.yaml").write_text(
            "provider: github\norigin: https://github.com\nportalImages: ghcr.io/org/src\n")
        configure = ("--local", "configure")
        self.cli(*configure, "--domain", "lab.internal", "--dns-mode", "hosts", "--ingress-ip", "192.0.2.10")
        self.assertIn("192.0.2.10 lab.internal", self.cli("--local", "dns", "--hosts").splitlines())
        args = ("--domain", "workspace.example.org", "--dns-mode", "public")
        self.assertIn("PASS settings", self.cli(*configure, "--check", *args))
        for invalid in ("lab.internal", "https://bad.example.org", "bad..example"):
            with self.assertRaises(subprocess.CalledProcessError):
                self.cli(*configure, "--domain", invalid, "--dns-mode", "public")
        self.assertEqual(self.domain.read_text(), "lab.internal\n")
        self.assertIn("dns_mode: hosts", self.cli(*configure, "--check"))
        self.cli(*configure, *args)
        self.assertEqual(self.domain.read_text(), "workspace.example.org\n")
        self.assertIn("Portal: https://workspace.example.org", self.cli("--local", "dns", "--plan"))
        self.assertIn("dns_mode: public", self.cli(*configure, "--check"))

    def test_independent_git_and_registry(self):
        inv = self.root / "inventory.yaml"
        inv.write_text("all: {}\n")
        self.env["PLATFORM_INVENTORY"] = str(inv)
        delivery = self.domain.with_name("delivery.yaml")
        for git, registry, images in (("github", "gitlab", "registry.gitlab.com"),
                                      ("gitlab", "ghcr", "ghcr.io"),
                                      ("github", "private", "harbor.example.org:8443")):
            origin = "github.com" if git == "github" else "git.example.org"
            delivery.write_text(f"provider: {git}\norigin: https://{origin}\nportalImages: {images}/org/app\n")
            result = self.cli("--local", "configure", "--git-provider", git, "--registry-provider", registry,
                              "--access-mode", "internal", "--dns-mode", "public")
            self.assertIn("registry_provider: " + registry, result)
            self.assertIn("git_provider: " + git, result)

    def test_interactive_offline_and_ansible_settings(self):
        inv = self.root / "hosts.yaml"
        self.env["PLATFORM_INVENTORY"] = str(inv)
        delivery = self.domain.with_name("delivery.yaml")
        delivery.write_text("provider: gitlab\norigin: https://git.example.org\nportalImages: registry.example.org/team/src\n")
        subprocess.run([installer / "cli.sh", "--local", "init", "--interactive"],
                       input="\n\nnode-1\ninternal\noffline\nhosts\ngitlab\ngitlab\ninternal_ca\n192.0.2.21\n192.0.2.20/32\n",
                       env=self.env, text=True, check=True)
        result = self.cli("--local", "configure", "--check")
        self.assertIn("installation_mode: offline", result)
        self.assertIn("registry_provider: gitlab", result)
        self.stub("ansible-inventory", """echo '{"_meta":{"hostvars":{"first":{"ansible_connection":"local"}}},
            "k3s_servers":{"hosts":["first"]}}'""")
        self.stub("ansible-playbook", 'echo "$UV_OFFLINE $@"')
        env = self.env.copy()
        env["PATH"] = str(self.root) + ":" + os.environ["PATH"]
        result = subprocess.check_output([installer / "cli.sh", "--local", "preflight", "--check"],
                                         env=env, text=True)
        self.assertIn('"installation_mode": "offline"', result)
        self.assertIn(f"1 -i {inv} -e", result)
        delivery.write_text(delivery.read_text().replace("registry.example.org", "registry.gitlab.com"))
        with self.assertRaises(subprocess.CalledProcessError):
            self.cli("--local", "configure", "--check")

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
        self.domain.with_name("tls.yaml").write_text("provider: existing\nadminCIDRs: [192.0.2.0/24]\n")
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
        self.domain.with_name("tls.yaml").write_text("provider: existing\nadminCIDRs: [192.0.2.0/24]\n")
        self.assertNotIn("--add-host", self.cli("verify", "dns"))
        (self.root / "ingress-ip.txt").write_text("192.0.2.1\n")
        self.assertIn("site.example.org:192.0.2.1", self.cli("bootstrap").splitlines())
        self.env["PLATFORM_INGRESS_IP"] = "192.0.2.2"
        self.assertNotIn("--add-host", self.cli("preflight"))
        for stage in ("dns", "https", "platform"):
            args = self.cli("verify", stage)
            self.assertEqual(args.count("--add-host"), 10)
            self.assertIn("site.example.org:192.0.2.2", args.splitlines())
            for service in ("argocd", "grafana", "auth", "auth-admin"):
                self.assertIn(service + ".site.example.org:192.0.2.2", args)
            if stage in ("dns", "https"):
                for private in ("inventory.yaml", "kubeconfig", "ca.key", "SSH_AUTH_SOCK"):
                    self.assertNotIn(private, args)
                self.assertEqual("ca.crt,readonly" in args, stage == "https")

        self.domain.write_text("workspace.example.org")
        mapped = self.cli("verify", "dns")
        self.assertIn("workspace.example.org:192.0.2.2", mapped.splitlines())
        self.assertNotIn("portal.workspace.example.org", mapped)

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
