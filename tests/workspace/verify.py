"""Isolated Coder-free smoke test. No cluster, published ports or host mounts."""

import json
import secrets
import subprocess
import tempfile
from contextlib import ExitStack
from pathlib import Path

PYTHON = "python:3.11-slim"
TRAEFIK = "traefik:v3.7.16"
USERS = ("alice", "bob")
BASE = "ws-check-" + secrets.token_hex(6)

# Synthetic sessions. Only the verifier and the authorization service know them.
AUTH = """
import json, sys
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
sessions = json.loads(Path('/keys/sessions').read_text() if sys.argv[1]=='--mounted' else sys.argv[1])
class Auth(BaseHTTPRequestHandler):
    def do_GET(self):
        owner = sessions.get(self.headers.get('Authorization'))
        self.send_response(200 if owner and self.path == '/' + owner else 403)
        self.end_headers()
HTTPServer(('', 8000), Auth).serve_forever()
"""
APP = """
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
class App(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(500 if 'Authorization' in self.headers else 200)
        self.send_header('X-Workspace-Probe', 'reached')
        self.end_headers()
        self.wfile.write(Path('/home/workspace/private').read_bytes())
HTTPServer(('', 8000), App).serve_forever()
"""
CLIENT = """
import http.client, json, sys, time
for dest, token, status, body in json.load(sys.stdin):
    # ForwardAuth waits up to 30 s. Closing early cancels that request.
    outage = status == 500
    attempts = 1 if outage else 15
    observations = set()
    for attempt in range(attempts):
        c = http.client.HTTPConnection(*(sys.argv[1:] or ['gateway', 8080]),
                                       timeout=40 if outage else 2)
        try:
            c.request('GET', '/', headers={'Host': dest+'.test', 'Authorization':token,
                                            'X-Forwarded-Host': 'alice.test'})
            r = c.getresponse()
            if status != 200 and (r.status < 400 or r.getheader('X-Workspace-Probe')):
                raise SystemExit(f'{dest} unexpected access or backend reached (HTTP {r.status})')
            data = r.read()
            observations.add(f'HTTP {r.status}')
            if status != 200 and data in (b'alice', b'bob'):
                raise SystemExit(f'{dest} private data returned')
            if r.status == status:
                if body and data != body.encode():
                    raise SystemExit(f'{dest} unexpected workspace content')
                break
        except (OSError, http.client.HTTPException) as exc:
            observations.add(type(exc).__name__)
        finally:
            c.close()
        if attempt + 1 < attempts:
            time.sleep(.3)
    else:
        raise SystemExit(f'{dest} expected HTTP {status}, observed {sorted(observations)}')
"""


def docker(*args, stdin=None):
    return subprocess.run(
        ["docker", *args], input=stdin, text=True, check=True, stdout=subprocess.PIPE
    ).stdout.strip()


def config():
    http = {
        "routers": {},
        "services": {},
        "middlewares": {
            "strip": {"headers": {"customRequestHeaders": {"Authorization": ""}}}
        },
    }
    for user in USERS:
        http["routers"][user] = {
            "rule": f"Host(`{user}.test`)",
            "service": user,
            "middlewares": [user, "strip"],
        }
        http["middlewares"][user] = {
            "forwardAuth": {
                "address": f"http://auth:8000/{user}",
                "authRequestHeaders": ["Authorization"],
            }
        }
        http["services"][user] = {
            "loadBalancer": {"servers": [{"url": f"http://{user}:8000"}]}
        }
    return json.dumps({"http": http})


def main():
    with ExitStack() as cleanup:
        nets = {}
        for name in (*USERS, "front"):
            nets[name] = BASE + "-" + name
            nid = docker("network", "create", "--internal", nets[name])
            cleanup.callback(docker, "network", "rm", nid)
        volumes = {}
        for name in (*USERS, "project", "shared"):
            volume = docker("volume", "create", BASE + "-" + name)
            volumes[name] = volume
            cleanup.callback(remove_if_present, volume)
        mounts = [
            arg for key, vol in volumes.items() for arg in ("-v", vol + ":/" + key)
        ]
        docker(
            "run",
            "--rm",
            "--network",
            "none",
            *mounts,
            PYTHON,
            "sh",
            "-ec",
            "chown 1000:1000 /alice /bob /project /shared; echo public >/shared/sample",
        )

        def create(net, alias, args, start=True):
            cid = docker(
                "create",
                "--network",
                nets[net],
                "--network-alias",
                alias,
                "--user",
                "1000:1000",
                "--cap-drop",
                "ALL",
                *(["--read-only"] if alias != "gateway" else []),
                "--security-opt",
                "no-new-privileges",
                *args,
            )
            cleanup.callback(remove_container, cid)
            if start:
                docker("start", cid)
            return cid

        def workspace(user):
            return create(
                user,
                user,
                [
                    "-v",
                    volumes[user] + ":/home/workspace",
                    "-v",
                    volumes["project"] + ":/project",
                    "-v",
                    volumes["shared"] + ":/shared:ro",
                    PYTHON,
                    "python",
                    "-c",
                    APP,
                ],
            )

        alice, bob = map(workspace, USERS)
        for user, cid in zip(USERS, (alice, bob)):
            docker(
                "exec",
                cid,
                "sh",
                "-ec",
                f"""
                echo -n {user} >/home/workspace/private
                echo {user} >/project/{user}
                test "$(cat /shared/sample)" = public
                if touch /shared/write 2>/dev/null; then exit 1; fi
            """,
            )
        for cid, other in ((alice, "bob"), (bob, "alice")):
            docker(
                "exec", cid, "sh", "-ec", f'test "$(cat /project/{other})" = {other}'
            )
        print("PASS project RW, shared RO")
        tokens = {u: "Bearer " + secrets.token_hex(24) for u in USERS}
        auth = create(
            "front",
            "auth",
            [
                PYTHON,
                "python",
                "-c",
                AUTH,
                json.dumps({v: k for k, v in tokens.items()}),
            ],
        )
        gateway = create(
            "front",
            "gateway",
            [
                TRAEFIK,
                "--entrypoints.web.address=:8080",
                "--providers.file.filename=/tmp/routes.yaml",
                "--providers.file.watch=false",
                "--global.checknewversion=false",
            ],
            False,
        )
        for user in USERS:
            docker("network", "connect", nets[user], gateway)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "routes.yaml"
            path.write_text(config())
            path.chmod(0o644)
            docker("cp", str(path), gateway + ":/tmp/routes.yaml")
        docker("start", gateway)
        client = create("front", "client", [PYTHON, "sleep", "300"])

        def check(*cases):
            docker(
                "exec", "-i", client, "python", "-c", CLIENT, stdin=json.dumps(cases)
            )

        own = [(u, tokens[u], 200, u) for u in USERS]
        check(
            *own,
            ("alice", tokens["bob"], 403, ""),
            ("bob", tokens["alice"], 403, ""),
            ("alice", "", 403, ""),
        )
        print("PASS own only, anonymous denied, credentials stripped")
        for source, target in ((alice, bob), (bob, alice)):
            ip = docker(
                "inspect",
                "-f",
                "{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}",
                target,
            )
            docker(
                "exec",
                source,
                "python",
                "-c",
                """
import socket, sys
s = socket.socket()
s.settimeout(1)
if s.connect_ex((sys.argv[1],8000)) == 0:
    raise SystemExit("unexpected cross-workspace access")
""",
                ip,
            )
        print("PASS direct access blocked both ways")
        docker("stop", "-t", "1", alice)
        check(own[1])
        if docker("inspect", "-f", "{{.State.Running}}", alice) != "false":
            raise RuntimeError("Alice still running")
        docker("rm", "-v", alice)
        alice = workspace("alice")
        check(*own)
        print("PASS recreated Alice with retained home, Bob available")
        docker("stop", "-t", "1", auth)
        check(("bob", tokens["bob"], 500, ""))
        print("PASS auth outage denied")
        docker("rm", "-fv", auth)
        create(
            "front",
            "auth",
            [PYTHON, "python", "-c", AUTH, json.dumps({tokens["bob"]: "bob"})],
        )
        check(("alice", tokens["alice"], 403, ""), own[1])
        print("PASS revoked session denied on new requests")
        docker("rm", "-fv", alice)
        docker("volume", "rm", volumes["alice"])
        check(own[1])
        docker("exec", bob, "sh", "-ec", 'test "$(cat /project/alice)" = alice')
        print("PASS Alice deleted, Bob and project data retained")


def remove_container(cid):
    if cid in docker("ps", "-aq", "--no-trunc").splitlines():
        docker("rm", "-fv", cid)


def remove_if_present(volume):
    if volume in docker("volume", "ls", "-q").splitlines():
        docker("volume", "rm", volume)


if __name__ == "__main__":
    main()
