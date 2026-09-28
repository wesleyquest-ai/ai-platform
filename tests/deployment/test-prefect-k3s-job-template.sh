#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
BASE_TEMPLATE="${ROOT_DIR}/deploy/kubernetes/base/prefect-worker/base-job-template.yaml"
WORKER_VALUES="${ROOT_DIR}/deploy/kubernetes/addons/prefect/workers/cpu-default/values.yaml"
LIMIT_RANGE="${ROOT_DIR}/deploy/kubernetes/base/limit-ranges/ai-jobs.yaml"

grep -Fq '"name": "workflow-minio-credentials"' "${BASE_TEMPLATE}"
grep -Fq '"name": "workflow-registry-credentials"' "${BASE_TEMPLATE}"
grep -Fq 'existingConfigMapName: prefect-worker-base-job-template' "${WORKER_VALUES}"
grep -Fq 'defaultRequest:' "${LIMIT_RANGE}"
grep -Fq 'cpu: 100m' "${LIMIT_RANGE}"
grep -Fq 'memory: 256Mi' "${LIMIT_RANGE}"
grep -Fq 'default:' "${LIMIT_RANGE}"
grep -Fq 'cpu: 500m' "${LIMIT_RANGE}"
grep -Fq 'memory: 512Mi' "${LIMIT_RANGE}"
grep -Fq 'limit-ranges/ai-jobs.yaml' "${ROOT_DIR}/deploy/kubernetes/base/kustomization.yaml"

for workflow in data-ingestion training; do
  config="${ROOT_DIR}/workflows/mlops/${workflow}/prefect.yaml"
  grep -Fq 'build: null' "${config}"
  grep -Fq 'push: null' "${config}"
  grep -Fq 'image: "{{ $WORKFLOW_IMAGE }}"' "${config}"
  grep -Fq 'cpu_request:' "${config}"
  grep -Fq 'cpu_limit:' "${config}"
  grep -Fq 'memory_request:' "${config}"
  grep -Fq 'memory_limit:' "${config}"
  if grep -Fq 'AWS_SECRET_ACCESS_KEY' "${config}"; then
    echo "K3s deployment metadata must not contain AWS credentials: ${config}" >&2
    exit 1
  fi
done

for workflow in data-ingestion training; do
  config="${ROOT_DIR}/workflows/mlops/${workflow}/prefect.compose.yaml"
  grep -Fq 'mem_limit:' "${config}"
  grep -Fq 'memswap_limit:' "${config}"
  grep -Fq 'nano_cpus:' "${config}"
  grep -Fq 'pids_limit:' "${config}"
done

echo "Prefect resource and K3s job template validation passed."
