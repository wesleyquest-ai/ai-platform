"""Prepare a local Portal image change for review. No commit, push or cluster access."""

import argparse
import re
import subprocess
import sys
from pathlib import Path

import yaml

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "portal/backend"))
from sync_renderer import sync
from app.rendering.cluster_config import CLUSTER_DIR, PORTAL_MANIFEST, PORTAL_OVERLAY

OVERLAY = Path(PORTAL_OVERLAY)
MANIFEST = Path(PORTAL_MANIFEST)
COMPONENTS = {"frontend", "backend"}


def git(*args, cwd=None, env=None):
    return subprocess.check_output(["git", *args], cwd=cwd, env=env, text=True).strip()


def update(checkout, prefix, revision, components):
    if (
        not components
        or not set(components) <= COMPONENTS
        or not re.fullmatch("[0-9a-f]{40}", revision)
    ):
        raise ValueError("Expected a full source SHA and known components")
    if "backend" in components:
        sync(checkout, revision=revision)
    path = checkout / MANIFEST
    before = path.read_text()
    expected = yaml.safe_load(before)
    if (
        expected.get("namespace") != "portal"
        or (checkout / f"{CLUSTER_DIR}/installer-api").read_text().strip() != "12"
    ):
        raise ValueError("Image promotion requires the shared Portal (installer API 12)")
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
    try:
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
    except BaseException:
        path.write_text(before)
        raise
    return True


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("checkout", type=Path, help="Local GitOps review checkout")
    parser.add_argument(
        "revision", help="Full source commit SHA of the published images"
    )
    parser.add_argument("components", nargs="+", choices=sorted(COMPONENTS))
    args = parser.parse_args()
    prefix = yaml.safe_load(
        (args.checkout / f"{CLUSTER_DIR}/config/delivery.yaml").read_text()
    )["portalImages"]
    if update(args.checkout, prefix, args.revision, args.components):
        print("Review the local GitOps diff and submit it for approval.")
    else:
        print("Already up to date.")
