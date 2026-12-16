#!/bin/sh
set -eu
set +x
case "$COMPONENT" in frontend|backend) ;; *) exit 2 ;; esac
umask 077
export DOCKER_CONFIG="$(mktemp -d)"
trap 'rm -rf -- "$DOCKER_CONFIG"' EXIT
auth=$(printf '%s:%s' "$CI_REGISTRY_USER" "$CI_REGISTRY_PASSWORD" | base64 | tr -d '\n')
printf '{"auths":{"%s":{"auth":"%s"}}}\n' "$CI_REGISTRY" "$auth" > "$DOCKER_CONFIG/config.json"
buildctl-daemonless.sh build --frontend dockerfile.v0 \
  --local context="portal/$COMPONENT" --local dockerfile="portal/$COMPONENT" \
  --opt platform=linux/amd64 \
  --output "type=image,name=$CI_REGISTRY_IMAGE/portal-$COMPONENT:$CI_COMMIT_SHA,push=true"
touch "published-$COMPONENT"
