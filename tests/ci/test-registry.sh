#!/usr/bin/env bash
# Use an empty environment so CI credentials cannot influence these tests.
set -euo pipefail
cd "$(dirname "$0")/../.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
github() {
  env -i PATH="$PATH" GITHUB_ACTIONS=true GITHUB_REPOSITORY=Team/Source \
    GITHUB_ENV="$tmp/env" GITHUB_OUTPUT="$tmp/output" PORTAL_IMAGES="$1" sh scripts/ci/resolve-registry.sh
}
gitlab() {
  env -i PATH="$PATH" "$@" sh -ec '. scripts/ci/resolve-registry.sh; echo "$prefix $registry $PUBLISH_USER"'
}
while read -r expected prefix; do
  if github "$prefix" 2>/dev/null; then result=ok; else result=bad; fi
  [[ $result == "$expected" ]] || { echo "Unexpected result for $prefix"; exit 1; }
done < tests/ci/registry-cases.txt
github ''
grep -Fxq 'IMAGE=ghcr.io/team/source/workspace-python-cpu' "$tmp/env"
github registry.example.org:5050/team/app
grep -Fxq 'registry=registry.example.org:5050' "$tmp/output"
grep -Fxq 'PORTAL_IMAGES=registry.example.org:5050/team/app' "$tmp/env"
native=(CI_REGISTRY=registry.example.org CI_REGISTRY_IMAGE=registry.example.org/org/src
        CI_REGISTRY_USER=runner CI_REGISTRY_PASSWORD=fixture)
[[ $(gitlab "${native[@]}") == 'registry.example.org/org/src registry.example.org runner' ]]
[[ $(gitlab PORTAL_IMAGES=private.example.org/team/app PUBLISH_USER=publisher PUBLISH_PASSWORD=fixture) == \
  'private.example.org/team/app private.example.org publisher' ]]
if gitlab "${native[@]}" PORTAL_IMAGES=other.example.org/team/app 2>/dev/null; then exit 1; fi
for invalid in host/app https://host/app host.org/app:tag host.org/../app $'host.org/app\nOTHER=x'; do
  if github "$invalid" 2>/dev/null; then exit 1; fi
done
# Intercept BuildKit locally, including the exact push target and auth host.
cat > "$tmp/buildctl-daemonless.sh" <<'STUB'
#!/bin/sh
set -eu
if [ -z "${DOCKER_CONFIG:-}" ]; then
  printf '%s\n' "$@"
  exit 0
fi
printf '{"containerimage.digest":"sha256:%064d"}\n' 1 > "$DOCKER_CONFIG/metadata.json"
grep -Fq '"auths":{"private.example.org:5050":' "$DOCKER_CONFIG/config.json"
printf '%s\n' "$@"
STUB
chmod +x "$tmp/buildctl-daemonless.sh"
for component in frontend backend; do
  env -i PATH="$tmp:$PATH" COMPONENT="$component" CI_COMMIT_SHA=fixture \
    sh scripts/ci/build-portal.sh --check > "$tmp/check"
  grep -Fxq "context=portal/$component" "$tmp/check"
  if grep -q 'push=true' "$tmp/check"; then exit 1; fi
  env -i PATH="$tmp:$PATH" "${native[@]}" COMPONENT="$component" CI_COMMIT_SHA=fixture \
    PORTAL_IMAGES=private.example.org:5050/team/app PUBLISH_USER=publisher PUBLISH_PASSWORD=fixture \
    sh scripts/ci/build-portal.sh > "$tmp/args"
  grep -Fxq "type=image,name=private.example.org:5050/team/app/portal-$component:fixture,push=true" "$tmp/args"
done
echo 'Registry selection and BuildKit targets passed'

# No live Docker daemon or Registry. Refuse a changed tag before pushing.
cat > "$tmp/docker" <<'STUB'
#!/bin/sh
set -eu
case "$*" in
  *RepoDigests*) echo "registry.example.org/team/editor@$TESTED" ;;
  "image inspect "*) echo "$CURRENT" ;;
  "push "*) touch "$LOG" ;;
  *) exit 2 ;;
esac
STUB
chmod +x "$tmp/docker"
export TESTED="sha256:$(printf '%064d' 1)" LOG="$tmp/push"
echo "$TESTED" > "$tmp/tested"
publish() {
  CURRENT="$1" PATH="$tmp:$PATH" GITHUB_STEP_SUMMARY='' bash scripts/ci/push-workspace.sh \
    registry.example.org/team/editor:fixture "$tmp/tested"
}
if publish "sha256:$(printf '%064d' 2)" 2>/dev/null; then exit 1; fi
test ! -e "$LOG"
publish "$TESTED" >"$tmp/result"
test -f "$LOG"
grep -Fxq "registry.example.org/team/editor@$TESTED" "$tmp/result"
