#!/usr/bin/env bash
set -euo pipefail
case ${1:-} in
  --bundle) archive=$(realpath -m "${2:?Specify a new tar.gz output file}"); test ! -e "$archive" ;;
  --check|"") ;;
  *) exit 2 ;;
esac
cd "$(dirname "$0")"
runtime=${RUNTIME:-docker}
context=$(mktemp -d)
trap 'rm -r -- "$context"' EXIT
# Copy only public playbooks, never the checkout, inventory or credentials.
ansible-builder create -f execution-environment.yaml -c "$context" --output-filename Containerfile
tools="$context/_build/tools"
platform="$context/_build/platform"
mkdir -p "$tools" "$platform/installer/remote"
(cd ../.. && tar --exclude=__pycache__ -cf - ansible/playbooks ansible/roles/storage) | tar -xf - -C "$platform"
cp ../run.sh "$platform/installer/"
mkdir -p "$platform/installer/local"
cp ../local/*.py ../local/registry.ere "$platform/installer/local/"
api=$(sed -n 's/^api=\([0-9][0-9]*\)$/\1/p' ../cli.sh)
[[ $api =~ ^[0-9]+$ ]]
printf '\nLABEL io.ai-platform.installer-api="%s"\n' "$api" >> "$context/Containerfile"
cp access.yaml "$platform/installer/remote/"
(
  cd "$tools"
  curl -fsSL --retry 3 https://dl.k8s.io/release/v1.37.2/bin/linux/amd64/kubectl -o kubectl
  curl -fsSL --retry 3 https://get.helm.sh/helm-v4.3.2-linux-amd64.tar.gz -o helm.tar.gz
  curl -fsSL --retry 3 https://github.com/cert-manager/cmctl/releases/download/v2.7.0/cmctl_linux_amd64 -o cmctl
  sha256sum -c <<'SUMS'
d6eddda2b2357183f80596e7cc6e9ec2a385feb1fe1f88511131e1ef24191b47  cmctl
c04487523e7aa7d1493f7808174c899db93d7a9cf57531420cd76b9bd415f8f4  kubectl
d1c0278d46beab79582d7e50f5b3dc206944ba8e577cde618513fd07daa53983  helm.tar.gz
SUMS
  tar -xzf helm.tar.gz --strip-components=1 linux-amd64/helm
  unlink helm.tar.gz
  chmod 755 kubectl helm cmctl
)
chmod -R a+rX "$platform" "$tools"
if [[ ${1:-} == --bundle ]]; then
  cp ../cli.sh "$context/platform-installer"
  tar -C "$context" -czf "$archive" Containerfile _build platform-installer
  sha256sum "$archive"
  exit 0
fi
if [[ ${1:-} == --check ]]; then
  "$tools/kubectl" version --client
  "$tools/cmctl" renew --help >/dev/null
  "$tools/helm" version --short
  exit 0
fi
"$runtime" build --platform linux/amd64 -t "${INSTALLER_IMAGE:-ai-platform-installer:dev}" -f "$context/Containerfile" "$context"
