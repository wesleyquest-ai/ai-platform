#!/bin/sh
set -eu
set +x
case "$COMPONENT" in frontend|backend) ;; *) exit 2 ;; esac
case ${1:-} in
  --check)
    set --
    if [ "$COMPONENT" = frontend ]; then set -- --opt "build-arg:VITE_COMMIT_SHA=$CI_COMMIT_SHA"; fi
    exec buildctl-daemonless.sh build "$@" --frontend dockerfile.v0 \
      --local context="portal/$COMPONENT" --local dockerfile="portal/$COMPONENT" --opt platform=linux/amd64 ;;
  "") ;;
  *) exit 2 ;;
esac
. scripts/ci/resolve-registry.sh
umask 077
export DOCKER_CONFIG="$(mktemp -d)"
trap 'rm -rf -- "$DOCKER_CONFIG"' EXIT
auth=$(printf '%s:%s' "$PUBLISH_USER" "$PUBLISH_PASSWORD" | base64 | tr -d '\n')
printf '{"auths":{"%s":{"auth":"%s"}}}\n' "$registry" "$auth" > "$DOCKER_CONFIG/config.json"
umask 022
image="$prefix/portal-$COMPONENT:$CI_COMMIT_SHA"
if [ -n "${PORTAL_KANIKO_IMAGE:-}" ]; then
  if [ -n "${CI_SERVER_TLS_CA_FILE:-}" ]; then
    cat "$CI_SERVER_TLS_CA_FILE" >> /kaniko/ssl/certs/ca-certificates.crt
  fi
  set --
  if [ "$COMPONENT" = frontend ]; then set -- --build-arg "VITE_COMMIT_SHA=$CI_COMMIT_SHA"; fi
  /kaniko/executor "$@" --context "dir://$CI_PROJECT_DIR/portal/$COMPONENT" \
    --dockerfile "$CI_PROJECT_DIR/portal/$COMPONENT/Dockerfile" \
    --ignore-path "$DOCKER_CONFIG" --ignore-path "$CI_PROJECT_DIR" \
    --digest-file "$DOCKER_CONFIG/digest" --destination "$image"
  digest=$(cat "$DOCKER_CONFIG/digest")
else
  set --
  if [ "$COMPONENT" = frontend ]; then set -- --opt "build-arg:VITE_COMMIT_SHA=$CI_COMMIT_SHA"; fi
  buildctl-daemonless.sh build "$@" --frontend dockerfile.v0 \
    --local context="portal/$COMPONENT" --local dockerfile="portal/$COMPONENT" \
    --opt platform=linux/amd64 \
    --metadata-file "$DOCKER_CONFIG/metadata.json" --output "type=image,name=$image,push=true"
  digest=$(sed -n 's/.*"containerimage.digest"[[:space:]]*:[[:space:]]*"\(sha256:[a-f0-9]*\)".*/\1/p' "$DOCKER_CONFIG/metadata.json")
fi
printf '%s\n' "$digest" | grep -Eq '^sha256:[a-f0-9]{64}$'
printf '%s@%s\n' "${image%:*}" "$digest"
