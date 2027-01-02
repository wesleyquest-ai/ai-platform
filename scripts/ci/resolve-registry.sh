#!/bin/sh
# Sourced by GitLab builders (including BusyBox) or run by GitHub Actions.
set -eu
if [ "${GITHUB_ACTIONS:-}" = true ]; then
  default="ghcr.io/$(printf %s "${GITHUB_REPOSITORY:?}" | tr '[:upper:]' '[:lower:]')"
else
  default=${CI_REGISTRY_IMAGE:-}
fi
prefix=${PORTAL_IMAGES:-$default}
registry=${prefix%%/*}
case "$prefix" in
  *[!a-z0-9./:_-]*) echo 'Invalid PORTAL_IMAGES' >&2; exit 2 ;;
esac
pattern=$(cat foundation/installer/local/registry.ere)
[ -n "$pattern" ] && printf '%s\n' "$prefix" | LC_ALL=C grep -Eq "^$pattern$" ||
  { echo 'Expected PORTAL_IMAGES=registry.example.org/team/project' >&2; exit 2; }
if [ "${GITHUB_ACTIONS:-}" = true ]; then
  printf 'PORTAL_IMAGES=%s\nIMAGE=%s/workspace-python-cpu\n' "$prefix" "$prefix" >> "$GITHUB_ENV"
  printf 'registry=%s\n' "$registry" >> "$GITHUB_OUTPUT"
elif [ "$registry" = "${CI_REGISTRY:-}" ] && [ -z "${PUBLISH_USER:-}${PUBLISH_PASSWORD:-}" ]; then
  PUBLISH_USER=${CI_REGISTRY_USER:?}
  PUBLISH_PASSWORD=${CI_REGISTRY_PASSWORD:?}
else
  : "${PUBLISH_USER:?Provide registry credentials}" "${PUBLISH_PASSWORD:?Provide registry credentials}"
fi
