#!/usr/bin/env bash
set -euo pipefail

namespace="${NAMESPACE:-ai-platform}"
for app in postgresql minio prefect-server prefect-worker-cpu-default mlflow; do
  echo "== ${app} =="
  kubectl logs -n "${namespace}" -l "app.kubernetes.io/instance=${app}" --tail=80 --all-containers --prefix 2>/dev/null || true
done

