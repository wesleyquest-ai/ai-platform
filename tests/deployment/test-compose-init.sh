#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
COMPOSE_FILE="${ROOT_DIR}/deploy/compose/stacks/mlops.yaml"
EXPECTED_SERVICES=(
  gateway
  postgres
  minio
  minio-init
  prefect-server
  prefect-worker
  mlflow
  api
  web
)

for service in "${EXPECTED_SERVICES[@]}"; do
  if ! awk -v service="${service}" '
    $0 == "  " service ":" { in_service = 1; next }
    in_service && /^  [a-zA-Z0-9_-]+:$/ { exit }
    in_service && /^    init: true$/ { found = 1 }
    END { exit !found }
  ' "${COMPOSE_FILE}"; then
    echo "Compose service must enable init: ${service}" >&2
    exit 1
  fi
done

echo "Compose init validation passed."
