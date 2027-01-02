#!/usr/bin/env bash
# Run on a connected machine, using the same Python image and architecture as the service.
set -euo pipefail
cd "$(dirname "$0")"
image=${PYTHON_IMAGE:-$(sed -n 's/^ARG PYTHON_IMAGE=//p' Dockerfile)}
if compgen -G 'wheels/*.whl' >/dev/null; then
  echo 'Move the existing wheels aside before preparing a new bundle.' >&2
  exit 1
fi
tmp=$(mktemp -d)
container=""
cleanup() {
  if [[ -n $container ]]; then docker rm -f "$container" >/dev/null; fi
  rm -rf -- "$tmp"
}
trap cleanup EXIT
if [[ -n ${PIP_CONFIG_FILE:-} ]]; then install -m 600 "$PIP_CONFIG_FILE" "$tmp/pip.conf"; fi
if [[ -n ${PIP_CERT:-} ]]; then install -m 600 "$PIP_CERT" "$tmp/ca.crt"; fi
container=$(docker create --platform linux/amd64 --network "${WHEEL_NETWORK:-bridge}" -i \
  --entrypoint sh "$image" -ec '
    cd /tmp
    export PIP_DISABLE_PIP_VERSION_CHECK=1
    tar -xf -
    if [ -f pip.conf ]; then export PIP_CONFIG_FILE=/tmp/pip.conf; fi
    if [ -f ca.crt ]; then export PIP_CERT=/tmp/ca.crt; fi
    python -m pip download --only-binary=:all: --require-hashes -d /wheels -r uv-requirements.txt
    python -m pip install --no-index --find-links=/wheels --require-hashes -r uv-requirements.txt
    uv export --offline --locked --no-dev --no-emit-project -o requirements.txt >/dev/null
    python -m pip download --only-binary=:all: --require-hashes -d /wheels -r requirements.txt
  ')
tar -cf - pyproject.toml uv.lock uv-requirements.txt -C "$tmp" . | docker start -ai "$container"
test "$(docker inspect -f '{{.State.ExitCode}}' "$container")" = 0
mkdir -p wheels
docker cp "$container:/wheels/." wheels/
