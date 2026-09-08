#!/usr/bin/env bash
set -euo pipefail

K3S_VERSION="${K3S_VERSION:-v1.36.4+k3s1}"
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
CONFIG_FILE="${SCRIPT_DIR}/../config/server.yaml"

if [[ ${EUID} -ne 0 ]]; then
  echo "Run with sudo: sudo K3S_VERSION=${K3S_VERSION} $0" >&2
  exit 1
fi

if command -v k3s >/dev/null 2>&1; then
  echo "K3s is already installed: $(k3s --version | head -1)"
  exit 0
fi

install -D -m 0600 "${CONFIG_FILE}" /etc/rancher/k3s/config.yaml

installer="$(mktemp)"
trap 'rm -f "${installer}"' EXIT
curl --fail --silent --show-error --location https://get.k3s.io --output "${installer}"
chmod 0700 "${installer}"

INSTALL_K3S_VERSION="${K3S_VERSION}" "${installer}"
k3s kubectl wait --for=condition=Ready nodes --all --timeout=180s
k3s kubectl get nodes -o wide

