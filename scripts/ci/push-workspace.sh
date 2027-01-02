#!/usr/bin/env bash
set -euo pipefail
image=${1:?Provide image:tag}
tested=$(<"${2:?Provide result path}")
[[ $tested =~ ^sha256:[a-f0-9]{64}$ && $(docker image inspect --format '{{.Id}}' "$image") == "$tested" ]] ||
  { echo 'Workspace tag changed after verification' >&2; exit 1; }
docker push "$image"
repo=${image%:*}
ref=$(docker image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$tested" |
  awk -F@ -v repo="$repo" '$1 == repo {print}')
[[ ${ref#*@} =~ ^sha256:[a-f0-9]{64}$ && $ref != *$'\n'* ]]
echo "$ref"
if [[ -n ${GITHUB_STEP_SUMMARY:-} ]]; then echo "$ref" >> "$GITHUB_STEP_SUMMARY"; fi
