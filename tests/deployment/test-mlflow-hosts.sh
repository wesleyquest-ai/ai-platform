#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"

grep -Fq 'mlflow:5000' "${ROOT_DIR}/deploy/environments/local/compose.env.example"
grep -Fq 'localhost:5000' "${ROOT_DIR}/deploy/environments/local/compose.env.example"
grep -Fq 'mlflow.ai-platform.svc.cluster.local:5000' \
  "${ROOT_DIR}/deploy/kubernetes/addons/mlflow/values.yaml"
grep -Fq 'MLFLOW_S3_ENDPOINT_URL: http://minio:9000' \
  "${ROOT_DIR}/workflows/mlops/training/prefect.compose.yaml"
grep -Fq 'AWS_SECRET_ACCESS_KEY: "{{ $MINIO_SECRET_KEY }}"' \
  "${ROOT_DIR}/workflows/mlops/training/prefect.compose.yaml"
grep -Fq 'MLFLOW_S3_ENDPOINT_URL: http://minio.ai-platform.svc.cluster.local:9000' \
  "${ROOT_DIR}/workflows/mlops/training/prefect.yaml"

echo "MLflow internal Host validation passed."
