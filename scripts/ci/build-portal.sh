#!/bin/sh
set -eu
set +x
case "$COMPONENT" in frontend|backend) ;; *) exit 2 ;; esac
umask 077
export DOCKER_CONFIG="$(mktemp -d)"
trap 'rm -rf -- "$DOCKER_CONFIG"' EXIT
auth=$(printf '%s:%s' "$CI_REGISTRY_USER" "$CI_REGISTRY_PASSWORD" | base64 | tr -d '\n')
printf '{"auths":{"%s":{"auth":"%s"}}}\n' "$CI_REGISTRY" "$auth" > "$DOCKER_CONFIG/config.json"
umask 022
image="$CI_REGISTRY_IMAGE/portal-$COMPONENT:$CI_COMMIT_SHA"
if [ -n "${PORTAL_KANIKO_IMAGE:-}" ]; then
  if [ -n "${CI_SERVER_TLS_CA_FILE:-}" ]; then
    cat "$CI_SERVER_TLS_CA_FILE" >> /kaniko/ssl/certs/ca-certificates.crt
  fi
  set --
  if [ "$COMPONENT" = frontend ]; then set -- --build-arg "VITE_COMMIT_SHA=$CI_COMMIT_SHA"; fi
  /kaniko/executor "$@" --context "dir://$CI_PROJECT_DIR/portal/$COMPONENT" \
    --dockerfile "$CI_PROJECT_DIR/portal/$COMPONENT/Dockerfile" \
    --ignore-path "$DOCKER_CONFIG" --ignore-path "$CI_PROJECT_DIR" \
    --destination "$image"
else
  set --
  if [ "$COMPONENT" = frontend ]; then set -- --opt "build-arg:VITE_COMMIT_SHA=$CI_COMMIT_SHA"; fi
  buildctl-daemonless.sh build "$@" --frontend dockerfile.v0 \
    --local context="portal/$COMPONENT" --local dockerfile="portal/$COMPONENT" \
    --opt platform=linux/amd64 \
    --output "type=image,name=$image,push=true"
fi
touch "$CI_PROJECT_DIR/published-$COMPONENT"
