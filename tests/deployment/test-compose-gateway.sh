#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
CONFIG="${ROOT_DIR}/deploy/compose/gateway/default.conf.template"

for host in WEB_HOST API_HOST PREFECT_HOST MLFLOW_HOST MINIO_CONSOLE_HOST; do
  grep -Fq "server_name \${${host}};" "${CONFIG}"
done

for upstream in web:8080 api:8080 prefect-server:4200 mlflow:5000 minio:9001; do
  grep -Fq "proxy_pass http://${upstream};" "${CONFIG}"
done

grep -Fq 'AI_PLATFORM_HTTP_PORT:-28080' "${ROOT_DIR}/deploy/compose/stacks/mlops.yaml"

echo "Compose gateway validation passed."
