"""Copy or check the standalone project renderer in a GitOps checkout."""

import argparse
import subprocess
from pathlib import Path

MODULES = ("cluster_config.py", "project_renderer.py", "storage_config.py", "service_renderer.py")


def git_has_rendering(revision, folder):
    return bool(subprocess.check_output(["git", "ls-tree", "--full-tree", revision, str(folder)]))


def sync(checkout, *, check=True, revision=None):
    if not check and revision:
        raise ValueError("Only the local renderer can be copied")
    if not (checkout / "projects/render.py").is_file():
        raise ValueError("Expected a GitOps checkout with projects/render.py")
    folder = Path("portal/backend/app/rendering")
    if revision:
        # Older published SHAs stored the same four files directly under app.
        if not git_has_rendering(revision, folder):
            folder = folder.parent
    for name in MODULES:
        if revision:
            source = subprocess.check_output(["git", "show", f"{revision}:{folder}/{name}"])
        else:
            source = (Path(__file__).parent / "app/rendering" / name).read_bytes()
        target = checkout / "projects" / name
        if check:
            if not target.is_file() or target.read_bytes() != source:
                raise ValueError(f"GitOps renderer mismatch for {name}. Review sync_renderer.py.")
        else:
            target.write_bytes(source)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("gitops", type=Path, help="GitOps repository root")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    try:
        sync(args.gitops, check=args.check)
    except ValueError as exc:
        parser.error(str(exc))
