#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"

test -f "${ROOT_DIR}/deploy/compose/stacks/mlops.yaml"
test -f "${ROOT_DIR}/deploy/kubernetes/helmfile.yaml.gotmpl"
test -f "${ROOT_DIR}/deploy/kubernetes/helmfiles/mlops.yaml.gotmpl"
test -f "${ROOT_DIR}/deploy/environments/prod/platform.yaml"
test ! -d "${ROOT_DIR}/deploy/environments/dev"
test -f "${ROOT_DIR}/services/agents/README.md"
test -f "${ROOT_DIR}/services/mcp/README.md"
test ! -d "${ROOT_DIR}/services/metadata-agent"
test ! -d "${ROOT_DIR}/services/metadata-mcp"

grep -Fq 'ENV ?= prod' "${ROOT_DIR}/Makefile"
grep -Fq 'STACK ?= mlops' "${ROOT_DIR}/Makefile"
grep -Fq 'COMPOSE_FILE ?= deploy/compose/stacks/$(STACK).yaml' "${ROOT_DIR}/Makefile"

grep -Fq 'metadata:' "${ROOT_DIR}/deploy/environments/prod/platform.yaml"
grep -Fq 'aiRuntime:' "${ROOT_DIR}/deploy/environments/prod/platform.yaml"
grep -Fq 'observability:' "${ROOT_DIR}/deploy/environments/prod/platform.yaml"

if grep -Fq 'environments/dev' "${ROOT_DIR}/deploy/kubernetes/helmfile.yaml.gotmpl"; then
  echo "K3s Helmfile must not define a long-lived dev environment" >&2
  exit 1
fi

echo "Platform layout validation passed."
