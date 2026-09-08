#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
ENV_FILE="${1:-${ROOT_DIR}/deploy/environments/local/compose.env}"
COMPOSE_FILE="${ROOT_DIR}/deploy/compose/compose.yaml"

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "Compose env file not found: ${ENV_FILE}" >&2
  exit 1
fi

compose_exec() {
  docker compose --env-file "${ENV_FILE}" -f "${COMPOSE_FILE}" exec -T "$@"
}

check_service() {
  local name="$1"
  shift
  local attempt
  for attempt in $(seq 1 30); do
    if compose_exec "$@" >/dev/null 2>&1; then
      echo "OK: ${name}"
      return 0
    fi
    sleep 2
  done
  echo "Smoke test failed: ${name}" >&2
  return 1
}

check_service api api python -c \
  "import urllib.request as u; u.urlopen('http://localhost:8080/healthz', timeout=2)"
check_service web web node -e \
  "fetch('http://localhost:8080').then(r => { if (!r.ok) process.exit(1) }).catch(() => process.exit(1))"
check_service minio api python -c \
  "import urllib.request as u; u.urlopen('http://minio:9000/minio/health/live', timeout=2)"
check_service prefect prefect-server python -c \
  "import urllib.request as u; u.urlopen('http://localhost:4200/api/health', timeout=2)"
check_service prefect-worker prefect-worker python -c \
  "import urllib.request as u; u.urlopen('http://localhost:8080/health', timeout=2)"
check_service mlflow mlflow python -c \
  "import urllib.request as u; u.urlopen('http://localhost:5000/health', timeout=2)"

echo "Compose smoke test passed."
