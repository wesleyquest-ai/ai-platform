#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
temp=$(mktemp -d)
cleanup() {
  if [[ -s $temp/id ]]; then docker image rm "$tag" >/dev/null 2>&1 || true; fi
  rm -rf -- "$temp"
}
trap cleanup EXIT
git archive HEAD:templates/fastapi | tar -x -C "$temp"
cd "$temp"
tag="fastapi-check:$(openssl rand -hex 8)"
bash prepare-wheels.sh
docker build --tag "$tag" --network none --build-arg OFFLINE=1 --iidfile "$temp/id" .
bash tests/check.sh "$(cat "$temp/id")"
