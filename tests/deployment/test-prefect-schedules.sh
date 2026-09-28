#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"

assert_schedule() {
  local workflow="$1"
  local cron="$2"
  local slug="$3"
  local config

  for config in \
    "${ROOT_DIR}/workflows/mlops/${workflow}/prefect.yaml" \
    "${ROOT_DIR}/workflows/mlops/${workflow}/prefect.compose.yaml"; do
    grep -Fq "cron: \"${cron}\"" "${config}"
    grep -Fq "timezone: Asia/Seoul" "${config}"
    grep -Fq "active: true" "${config}"
    grep -Fq "slug: ${slug}" "${config}"
  done
}

assert_schedule data-ingestion "0 1 * * *" daily-data-ingestion
assert_schedule training "0 2 * * *" daily-training

echo "Prefect schedule validation passed."
