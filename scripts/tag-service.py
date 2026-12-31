"""Publish optional release aliases from a reviewed GitOps promotion in the app checkout."""

import argparse
import json
import re
import subprocess
from pathlib import Path


def run(*args):
    return subprocess.check_output(args, text=True).strip()


def publish(record, commit, apply=False):
    version, repo, digest = (record[key] for key in ("version", "repository", "digest"))
    if not (
        re.fullmatch(r"v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)", version)
        and re.fullmatch(
            r"[a-z0-9][a-z0-9.-]*(?::[0-9]+)?(?:/[a-z0-9][a-z0-9._-]*)+", repo
        )
        and re.fullmatch(r"sha256:[0-9a-f]{64}", digest)
        and re.fullmatch("[0-9a-f]{40}", commit)
    ):
        raise SystemExit("Invalid release or source SHA.")
    origin = run("git", "remote", "get-url", "--push", "origin")
    if origin.startswith("git@"):
        origin = "https://" + origin[4:].replace(":", "/", 1)
    if not record.get("source") or origin.removesuffix(".git") != record[
        "source"
    ].removesuffix(".git"):
        raise SystemExit("Use the matching app checkout and origin.")
    if run("git", "rev-parse", "--verify", commit + "^{commit}") != commit:
        raise SystemExit("Check the source commit.")
    if run("crane", "digest", repo + ":" + commit) != digest:
        raise SystemExit("Source SHA tag differs from the reviewed digest.")
    ref = "refs/tags/" + version
    existing = run("git", "ls-remote", "--refs", "origin", ref)
    if existing and existing.split()[0] != commit:
        raise SystemExit("Git tag already exists at another object.")
    tagged = version in run("crane", "ls", repo).splitlines()
    if tagged and run("crane", "digest", repo + ":" + version) != digest:
        raise SystemExit("Registry version already points to another image.")
    print(version, commit, repo + "@" + digest)
    if not apply:
        print(
            "Preview only. Confirm production health and immutable tag policies before --apply."
        )
        return
    if not existing:
        run("git", "push", "origin", commit + ":" + ref)
    if not tagged:
        run("crane", "tag", repo + "@" + digest, version)
    if run("crane", "digest", repo + ":" + version) != digest:
        raise SystemExit("Check the registry version before proceeding.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("record", type=Path)
    parser.add_argument("commit", help="Full application Git SHA published by CI")
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    publish(json.loads(args.record.read_text()), args.commit, args.apply)
