#!/bin/sh
set -eu

until mc alias set local http://minio:9000 "${MINIO_ROOT_USER}" "${MINIO_ROOT_PASSWORD}" >/dev/null 2>&1; do
  sleep 2
done

for bucket in mlflow-artifacts datasets models checkpoints prefect-results user-uploads; do
  mc mb --ignore-existing "local/${bucket}"
done

mc admin user add local "${MINIO_MLFLOW_ACCESS_KEY}" "${MINIO_MLFLOW_SECRET_KEY}"
mc admin policy attach local readwrite --user "${MINIO_MLFLOW_ACCESS_KEY}"

mc admin user add local "${MINIO_WORKFLOW_ACCESS_KEY}" "${MINIO_WORKFLOW_SECRET_KEY}"
mc admin policy attach local readwrite --user "${MINIO_WORKFLOW_ACCESS_KEY}"
