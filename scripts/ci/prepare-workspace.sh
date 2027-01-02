#!/usr/bin/env bash
set -euo pipefail
dest=foundation/images/workspace/python-cpu/starter
mkdir "$dest"
git archive HEAD:templates/fastapi | tar -x -C "$dest"
