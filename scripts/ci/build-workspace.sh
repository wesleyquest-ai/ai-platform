#!/usr/bin/env bash
# Keep the tested image in the current job's isolated Docker daemon.
set -euo pipefail
image=${1:?Provide image:tag}
revision=${2:?Provide source SHA}
bash scripts/ci/prepare-workspace.sh
docker build --platform linux/amd64 --tag "$image" \
  --label "org.opencontainers.image.source=${3:?Provide source URL}" \
  --label "org.opencontainers.image.revision=$revision" foundation/images/workspace/python-cpu
id=$(docker image inspect --format '{{.Id}}' "$image")
[[ $id =~ ^sha256:[a-f0-9]{64}$ ]]
bash scripts/ci/check-workspace.sh "$id"
printf '%s\n' "$id" > "${4:?Provide result path}"
