#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
python3 -m unittest discover -s tests/service
temp=$(mktemp -d)
trap 'rm -rf "$temp"' EXIT
dest="$temp/my api"
./scripts/new-service "$dest"
test "$(git -C "$dest" symbolic-ref --short HEAD)" = main
test -f "$dest/.github/workflows/image.yaml"
test -f "$dest/.gitlab-ci.yml"
test -f "$dest/tests/publish_dev.py"
test -f "$dest/.dockerignore"
test -f "$dest/uv.lock"
echo 'local change' >> "$dest/app/main.py"
if ./scripts/new-service "$dest"; then exit 1; fi
grep -qx 'local change' "$dest/app/main.py"
git init -q "$temp/empty"
git -C "$temp/empty" remote add origin "$temp/remote"
./scripts/new-service "$temp/empty"
test "$(git -C "$temp/empty" remote get-url origin)" = "$temp/remote"
git -C "$temp/empty" add .
git -C "$temp/empty" ls-files --error-unmatch .github/workflows/image.yaml
bash -n "$temp/empty/tests/check.sh"
echo "PASS new repository, existing remote and overwrite protection"
