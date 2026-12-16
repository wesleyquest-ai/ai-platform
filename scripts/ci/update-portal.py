"""Advance selected portal images on GitOps main. Run from a full source checkout."""

import base64
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

import yaml

OVERLAY = Path("apps/portal/overlays/development")
MANIFEST = OVERLAY / "kustomization.yaml"
COMPONENTS = {"frontend", "backend"}


def git(*args, cwd=None, env=None):
    return subprocess.check_output(["git", *args], cwd=cwd, env=env, text=True).strip()


def update(checkout, prefix, revision, components):
    path = checkout / MANIFEST
    before = path.read_text()
    expected = yaml.safe_load(before)
    text = before
    for component in components:
        name = f"{prefix}/portal-{component}"
        matches = [image for image in expected["images"] if image["name"] == name]
        if (
            len(matches) != 1
            or matches[0].get("newName", name) != name
            or "digest" in matches[0]
        ):
            raise ValueError(f"Unexpected image configuration for {name}")
        previous = matches[0]["newTag"]
        if previous == revision:
            continue
        if not re.fullmatch("[0-9a-f]{40}", previous):
            raise ValueError("Expected full source commit SHA")
        git("merge-base", "--is-ancestor", previous, revision)
        matches[0]["newTag"] = revision
        pattern = rf'(?m)^(  - name: {re.escape(name)}\n    newTag: )"{previous}"$'
        text, count = re.subn(pattern, lambda m: m[1] + f'"{revision}"', text)
        if count != 1:
            raise ValueError("Unexpected image tag layout")
    if yaml.safe_load(text) != expected:
        raise ValueError("Unexpected manifest changes")
    if text == before:
        return False
    path.write_text(text)
    rendered = subprocess.check_output(
        ["kubectl", "kustomize", str(checkout / OVERLAY)]
    )
    deployed = {
        doc["metadata"]["name"]: doc["spec"]["template"]["spec"]["containers"][0][
            "image"
        ]
        for doc in yaml.safe_load_all(rendered)
        if doc["kind"] == "Deployment"
    }
    for component in components:
        name = f"portal-{component}"
        if deployed.get(name) != f"{prefix}/{name}:{revision}":
            raise ValueError(f"Rendered image mismatch for {name}")
    return True


def publish(url, prefix, revision, components, auth):
    if (
        not components
        or not set(components) <= COMPONENTS
        or not re.fullmatch("[0-9a-f]{40}", revision)
    ):
        raise ValueError("Invalid components or revision")
    if git("rev-parse", "HEAD") != revision:
        raise ValueError("Source checkout does not match the published image")
    for attempt in range(3):
        with tempfile.TemporaryDirectory() as directory:
            checkout = Path(directory)
            git(
                "clone",
                "--quiet",
                "--depth=1",
                "--branch",
                "main",
                url,
                directory,
                cwd=checkout,
                env=auth,
            )
            if not update(checkout, prefix, revision, components):
                return
            git("fetch", "--quiet", "origin", "refs/heads/main")
            git("merge-base", "--is-ancestor", revision, "FETCH_HEAD")
            # Ignore newer changes to unrelated components, never deploy stale code.
            git(
                "diff",
                "--quiet",
                revision,
                "FETCH_HEAD",
                "--",
                *[f"portal/{c}" for c in components],
            )
            git(
                "-c",
                "user.name=Portal CI",
                "-c",
                "user.email=portal-ci@localhost",
                "commit",
                "-m",
                f"chore(portal): deploy {', '.join(components)} {revision[:12]}",
                "--",
                str(MANIFEST),
                cwd=checkout,
            )
            try:
                git("push", "origin", "HEAD:refs/heads/main", cwd=checkout, env=auth)
                return
            except subprocess.CalledProcessError:
                if attempt == 2 or git(
                    "ls-remote", url, "refs/heads/main", cwd=checkout, env=auth
                ).split()[0] == git("rev-parse", "HEAD^", cwd=checkout):
                    raise


if __name__ == "__main__":
    url = os.environ["GITOPS_URL"]
    parsed = urlsplit(url)
    if (
        parsed.scheme != "https"
        or not parsed.hostname
        or parsed.username
        or parsed.password
        or parsed.query
        or parsed.fragment
        or not parsed.path.endswith(".git")
    ):
        sys.exit("GITOPS_URL must be a credential-free HTTPS .git URL")
    token = os.environ.pop("GITOPS_TOKEN")
    if not token:
        sys.exit("Missing GitOps write credential")
    encoded = base64.b64encode(f"{os.environ['GITOPS_USER']}:{token}".encode()).decode()
    auth = dict(
        os.environ,
        GIT_TERMINAL_PROMPT="0",
        GIT_CONFIG_COUNT="2",
        GIT_CONFIG_KEY_0="http.extraHeader",
        GIT_CONFIG_VALUE_0="Authorization: Basic " + encoded,
        GIT_CONFIG_KEY_1="http.followRedirects",
        GIT_CONFIG_VALUE_1="false",
    )
    publish(
        url, os.environ["PORTAL_IMAGES"], sys.argv[1], json.loads(sys.argv[2]), auth
    )
