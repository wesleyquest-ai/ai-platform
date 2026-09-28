#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "${ROOT_DIR}"

find infrastructure ops -type f -name '*.sh' -print0 | xargs -0 -r -n1 bash -n
find tests -type f -name '*.sh' -print0 | xargs -0 -r -n1 bash -n
./tests/deployment/test-prefect-schedules.sh
./tests/deployment/test-prefect-k3s-job-template.sh
./tests/deployment/test-platform-layout.sh
./tests/deployment/test-compose-init.sh
./tests/deployment/test-compose-gateway.sh
python3 -m compileall -q services workflows packages
python3 -m json.tool packages/contracts/json-schema/workflow-run.schema.json >/dev/null

if command -v helm >/dev/null 2>&1; then
  helm lint deploy/kubernetes/charts/platform-config --set platform.postgresSuperuserPassword=x --set platform.prefectDatabasePassword=x --set platform.mlflowDatabasePassword=x --set platform.minioRootUser=x --set platform.minioRootPassword=12345678 --set platform.minioMlflowAccessKey=mlflow --set platform.minioMlflowSecretKey=12345678 --set platform.minioWorkflowAccessKey=x --set platform.minioWorkflowSecretKey=12345678
  helm lint deploy/kubernetes/charts/api
  helm lint deploy/kubernetes/charts/web
else
  echo "helm not installed; skipped chart lint" >&2
fi

if command -v kubectl >/dev/null 2>&1; then
  kubectl kustomize deploy/kubernetes/base >/dev/null
else
  echo "kubectl not installed; skipped kustomize render" >&2
fi

if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
  docker compose \
    --env-file deploy/environments/local/compose.env.example \
    -f deploy/compose/stacks/mlops.yaml \
    config --quiet
  docker compose \
    --env-file deploy/environments/local/compose.env.example \
    -f deploy/compose/stacks/mlops.yaml \
    config --format json | python3 tests/deployment/assert-compose-resources.py
else
  echo "docker compose not installed; skipped Compose render" >&2
fi

echo "Static validation passed."
