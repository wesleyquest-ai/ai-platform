#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
TARGET="${ROOT_DIR}/deploy/environments/local/compose.env"

if [[ -e "${TARGET}" ]]; then
  echo "Refusing to overwrite existing file: ${TARGET}" >&2
  exit 1
fi

command -v openssl >/dev/null || { echo "openssl is required" >&2; exit 1; }
umask 077

random_secret() {
  openssl rand -hex 24
}

sed \
  -e "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(random_secret)/" \
  -e "s/^PREFECT_DB_PASSWORD=.*/PREFECT_DB_PASSWORD=$(random_secret)/" \
  -e "s/^MLFLOW_DB_PASSWORD=.*/MLFLOW_DB_PASSWORD=$(random_secret)/" \
  -e "s/^MINIO_ROOT_PASSWORD=.*/MINIO_ROOT_PASSWORD=$(random_secret)/" \
  -e "s/^MINIO_MLFLOW_SECRET_KEY=.*/MINIO_MLFLOW_SECRET_KEY=$(random_secret)/" \
  -e "s/^MINIO_WORKFLOW_SECRET_KEY=.*/MINIO_WORKFLOW_SECRET_KEY=$(random_secret)/" \
  "${ROOT_DIR}/deploy/environments/local/compose.env.example" > "${TARGET}"

chmod 0600 "${TARGET}"
echo "Created ${TARGET} (gitignored, mode 0600)"
