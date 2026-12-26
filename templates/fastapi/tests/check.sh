#!/usr/bin/env bash
set -euo pipefail
image=${1:?Pass a built image}
container=$(docker run -d --read-only --network none --cap-drop ALL \
  --security-opt no-new-privileges --user 10001:10001 "$image")
trap 'docker rm -f "$container" >/dev/null' EXIT
docker exec -i "$container" python - < "$(dirname "$0")/test_api.py"
