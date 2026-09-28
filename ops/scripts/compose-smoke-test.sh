#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
ENV_FILE="${1:-${ROOT_DIR}/deploy/environments/local/compose.env}"
COMPOSE_FILE="${2:-${ROOT_DIR}/deploy/compose/stacks/mlops.yaml}"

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

web_host="$(compose_exec gateway printenv WEB_HOST)"
api_host="$(compose_exec gateway printenv API_HOST)"
prefect_host="$(compose_exec gateway printenv PREFECT_HOST)"
mlflow_host="$(compose_exec gateway printenv MLFLOW_HOST)"
minio_console_host="$(compose_exec gateway printenv MINIO_CONSOLE_HOST)"

check_service gateway-web api python -c \
  "import urllib.request as u; r=u.Request('http://gateway:8080/healthz', headers={'Host':'${web_host}'}); u.urlopen(r, timeout=2)"
check_service gateway-api api python -c \
  "import urllib.request as u; r=u.Request('http://gateway:8080/healthz', headers={'Host':'${api_host}'}); u.urlopen(r, timeout=2)"
check_service gateway-prefect api python -c \
  "import urllib.request as u; r=u.Request('http://gateway:8080/api/health', headers={'Host':'${prefect_host}'}); u.urlopen(r, timeout=2)"
check_service gateway-mlflow api python -c \
  "import urllib.request as u; r=u.Request('http://gateway:8080/health', headers={'Host':'${mlflow_host}'}); u.urlopen(r, timeout=2)"
check_service gateway-minio api python -c \
  "import urllib.request as u; r=u.Request('http://gateway:8080/', headers={'Host':'${minio_console_host}'}); u.urlopen(r, timeout=2)"

echo "Compose smoke test passed."
