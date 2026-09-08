#!/usr/bin/env bash
set -euo pipefail

pids=()
cleanup() {
  for pid in "${pids[@]:-}"; do kill "${pid}" 2>/dev/null || true; done
}
trap cleanup EXIT INT TERM

kubectl port-forward -n ai-platform service/prefect-server 4200:4200 & pids+=("$!")
kubectl port-forward -n ai-platform service/mlflow 5000:5000 & pids+=("$!")
kubectl port-forward -n ai-platform service/minio-console 9001:9001 & pids+=("$!")

echo "Prefect: http://localhost:4200"
echo "MLflow:  http://localhost:5000"
echo "MinIO:   http://localhost:9001"
echo "Press Ctrl+C to stop."
wait

