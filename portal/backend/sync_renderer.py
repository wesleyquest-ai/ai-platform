"""Copy or check the standalone project renderer in a GitOps checkout."""

import argparse
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("gitops", type=Path, help="GitOps repository root")
parser.add_argument("--check", action="store_true")
args = parser.parse_args()
for name in ("cluster_config.py", "project_renderer.py", "storage_config.py", "service_renderer.py"):
    source = Path(__file__).parent / "app" / name
    target = args.gitops / "projects" / name
    if not target.with_name("render.py").is_file():
        parser.error("Expected a GitOps checkout with projects/render.py")
    if args.check:
        if not target.is_file() or target.read_bytes() != source.read_bytes():
            raise SystemExit(f"Sync GitOps {name} with sync_renderer.py.")
    else:
        target.write_bytes(source.read_bytes())
