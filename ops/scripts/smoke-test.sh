#!/usr/bin/env bash
set -euo pipefail

tmp_dir="$(mktemp -d)"
cleanup() {
  [[ -f "${tmp_dir}/pids" ]] && xargs -r kill < "${tmp_dir}/pids" 2>/dev/null || true
  rm -rf "${tmp_dir}"
}
trap cleanup EXIT

kubectl wait -n ai-platform --for=condition=Ready pod --all --timeout=300s
kubectl port-forward -n ai-platform service/prefect-server 14200:4200 >"${tmp_dir}/prefect.log" 2>&1 & echo "$!" >>"${tmp_dir}/pids"
kubectl port-forward -n ai-platform service/mlflow 15000:5000 >"${tmp_dir}/mlflow.log" 2>&1 & echo "$!" >>"${tmp_dir}/pids"

for _ in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:14200/api/health >/dev/null && curl -fsS http://127.0.0.1:15000/health >/dev/null; then
    echo "Prefect and MLflow health checks passed."
    exit 0
  fi
  sleep 1
done

echo "Smoke test failed; port-forward logs:" >&2
sed -n '1,120p' "${tmp_dir}/prefect.log" >&2
sed -n '1,120p' "${tmp_dir}/mlflow.log" >&2
exit 1

