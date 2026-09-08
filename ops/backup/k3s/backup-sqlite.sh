#!/usr/bin/env bash
set -euo pipefail

destination="${1:-}"
if [[ -z "${destination}" || "${destination}" != /* ]]; then
  echo "Usage: sudo $0 /absolute/off-node/backup-directory" >&2
  exit 1
fi
if [[ ${EUID} -ne 0 ]]; then
  echo "Run as root so K3s can be stopped and protected files can be read." >&2
  exit 1
fi

install -d -m 0700 "${destination}"
timestamp="$(date -u +%Y%m%dT%H%M%SZ)"

systemctl stop k3s
trap 'systemctl start k3s' EXIT
tar -C /var/lib/rancher/k3s/server -czf "${destination}/k3s-sqlite-${timestamp}.tar.gz" db token
systemctl start k3s
trap - EXIT

sha256sum "${destination}/k3s-sqlite-${timestamp}.tar.gz" > "${destination}/k3s-sqlite-${timestamp}.tar.gz.sha256"
echo "Backup created in ${destination}. Copy it off the K3s node."

