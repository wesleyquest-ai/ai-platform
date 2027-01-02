#!/usr/bin/env bash
# Temporary trust for a GitLab test on the K3s server. Run as the login user.
set -euo pipefail
cd "$(dirname "$0")"
source ./read-setting.sh
host=$(setting GITLAB_HOST)
ip=$(setting GITLAB_BIND_IP)
port=$(setting GITLAB_REGISTRY_PORT 5050)
ca=${GITLAB_CA_FILE:-"$HOME/.local/share/ai-platform-issuer/ca.crt"}
[[ $host =~ ^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+$ && $port =~ ^[0-9]+$ ]] || exit 1
kube() { sudo k3s kubectl --request-timeout=15s "$@"; }
root=/var/lib/rancher/k3s/agent/etc/containerd
dir="$root/certs.d/$host:$port"
file="$dir/portal-gitlab-test.crt"
key=argocd-tls-certs-cm
marker=portal-gitlab-test-owner
read_cm() { kube -n argocd get configmap "$key" -o json; }
patch_cm() {
  read_cm | python3 -c '
import json,sys
mode,host,marker,ca=sys.argv[1:]
cm=json.load(sys.stdin)
data=cm.get("data",{})
ann=cm["metadata"].get("annotations",{})
patch={"metadata":{"resourceVersion":cm["metadata"]["resourceVersion"]}}
owned=ann.get(marker)==host and data.get(host)==ca
if mode=="apply":
    if host in data or marker in ann:
        if owned or (marker not in ann and data.get(host)==ca): sys.exit()
        sys.exit("Existing Argo CD configuration differs. Stopping.")
    patch["data"]={host:ca}
    patch["metadata"]["annotations"]={marker:host}
else:
    if not owned: sys.exit()
    patch["data"]={host:None}
    patch["metadata"]["annotations"]={marker:None}
print(json.dumps(patch))' "$1" "$host" "$marker" "$pem"
}
case ${1:-} in apply|remove) ;; *) echo 'Usage: bash test-trust.sh apply IMAGE:SHA | remove'; exit 2;; esac
pem=$(openssl x509 -in "$ca" -outform PEM)
if [[ $1 == remove ]]; then
  patch=$(patch_cm remove)
  if [[ -n $patch ]]; then kube -n argocd patch configmap "$key" --type=merge -p "$patch"; fi
  if sudo test -f "$file" && printf '%s\n' "$pem" | sudo cmp -s - "$file"; then
    sudo rm -- "$file"
    sudo rmdir "$dir" 2>/dev/null || true
  fi
  exit 0
fi
image=${2:-}
[[ $image =~ ^[a-zA-Z0-9._/-]+:[a-f0-9]{40}$ ]] || { echo 'Provide image path:SHA as the second argument'; exit 2; }
command -v dig >/dev/null || { echo 'Install dnsutils for dig. No changes made.'; exit 1; }
systemctl --version | head -1
dns=$(kube -n kube-system get svc kube-dns -o jsonpath='{.spec.clusterIP}')
answer=$(dig +short +tries=2 +time=3 @"$dns" "$host." A)
printf 'CoreDNS: %s -> %s\n' "$host" "$answer"
[[ $answer == "$ip" ]] || { echo 'Unexpected CoreDNS result. No changes made.'; exit 1; }
code=$(curl -q --noproxy '*' --cacert "$ca" --max-time 8 -sS -o /dev/null -w '%{http_code}' "https://$host:$port/v2/")
[[ $code == 401 ]] || { echo "Unexpected registry response: $code"; exit 1; }
sudo grep -Eq "^[[:space:]]*config_path[[:space:]]*=[[:space:]]*[\"']$root/certs[.]d[\"'][[:space:]]*$" "$root/config.toml" ||
  { echo 'Expected K3s containerd registry path not confirmed. No changes made.'; exit 1; }
patch=$(patch_cm apply)
if sudo test -e "$root/certs.d/${host}_${port}_" || sudo test -e "$dir/hosts.toml"; then
  echo 'Existing containerd registry configuration. No changes made.'; exit 1
fi
if sudo test -e "$dir" && ! sudo test -e "$file"; then
  echo 'Registry directory already exists. No changes made.'; exit 1
fi
if sudo test -e "$file"; then
  printf '%s\n' "$pem" | sudo cmp -s - "$file" || exit 1
else
  sudo mkdir -p "$dir"
  printf '%s\n' "$pem" | sudo sh -c 'set -C; umask 022; cat > "$1"' sh "$file"
fi
if [[ -n $patch ]]; then kube -n argocd patch configmap "$key" --type=merge -p "$patch"; fi
echo 'Testing registry without credentials'
if output=$(sudo k3s crictl pull "$host:$port/$image" 2>&1); then
  echo 'Image available. Check whether the registry allows anonymous pulls.'
elif grep -Eqi 'x509|certificate|no such host' <<<"$output"; then
  echo 'DNS or TLS verification failed'; exit 1
elif grep -Eqi '401|403|unauthorized|denied|insufficient.scope|no basic auth credentials' <<<"$output"; then
  echo 'Registry: authentication required (expected)'
else
  echo 'Registry: inconclusive. Check the crictl pull error on the server.'; exit 1
fi
