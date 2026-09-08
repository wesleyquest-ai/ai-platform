#!/usr/bin/env bash
set -euo pipefail

psql -v ON_ERROR_STOP=1 --username "${POSTGRES_USER}" --dbname postgres \
  --set=prefect_password="${PREFECT_DB_PASSWORD}" \
  --set=mlflow_password="${MLFLOW_DB_PASSWORD}" <<'EOSQL'
CREATE USER prefect WITH PASSWORD :'prefect_password';
CREATE DATABASE prefect OWNER prefect;
CREATE USER mlflow WITH PASSWORD :'mlflow_password';
CREATE DATABASE mlflow OWNER mlflow;
EOSQL
