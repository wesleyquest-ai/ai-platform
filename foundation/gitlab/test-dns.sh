#!/usr/bin/env bash
# Run as the login user on the GitLab/K3s server. Do not source .env as root.
set -euo pipefail
cd "$(dirname "$0")"
source ./read-setting.sh
host=$(setting GITLAB_HOST)
ip=$(setting GITLAB_BIND_IP)
web=$(setting GITLAB_HTTPS_PORT 8443)
registry=$(setting GITLAB_REGISTRY_PORT 5050)
ca=${GITLAB_CA_FILE:-"$HOME/.local/share/ai-platform-issuer/ca.crt"}
[[ $host =~ ^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+$ && $web =~ ^[0-9]+$ && $registry =~ ^[0-9]+$ ]] || exit 1
python3 -c 'import ipaddress,sys; ip=ipaddress.IPv4Address(sys.argv[1]); sys.exit(ip.is_unspecified or ip.is_loopback)' "$ip"
entry="$ip $host # ai-platform-gitlab-test"
key=gitlab-portal-test.server
block="$host:53 {
    hosts {
        $ip $host
    }
}"
dns() { sudo k3s kubectl -n kube-system "$@"; }
saved() { dns get configmap coredns-custom -o "go-template={{with index .data \"$key\"}}{{.}}{{end}}"; }
case ${1:-} in
  remove)
    existing=$(saved)
    if [[ $existing == "$block" ]]; then
      patch=$(python3 -c 'import json,sys; p="/data/"+sys.argv[1];print(json.dumps([dict(op="test",path=p,value=sys.argv[2]),dict(op="remove",path=p)]))' "$key" "$block")
      dns patch configmap coredns-custom --type=json -p "$patch"
    fi
    if grep -Fxq "$entry" /etc/hosts; then
      sudo python3 - "$entry" <<'PYHOST'
import sys
with open('/etc/hosts', 'r+b') as f:
    lines = f.readlines()
    f.seek(0)
    f.writelines(line for line in lines if line.rstrip(b'\r\n') != sys.argv[1].encode())
    f.truncate()
PYHOST
    fi
    exit 0 ;;
  apply|check) ;;
  *) echo 'Usage: bash test-dns.sh check|apply|remove'; exit 2 ;;
esac
[[ -r $ca ]] || { echo "CA certificate not readable: $ca. Set GITLAB_CA_FILE to the issuing CA certificate."; exit 1; }
for endpoint in "$web/users/sign_in" "$registry/v2/"; do
  status=$(curl -q --noproxy '*' --resolve "$host:${endpoint%%/*}:$ip" --cacert "$ca" --max-time 8 -sS -o /dev/null -w '%{http_code}' "https://$host:$endpoint")
  echo "$endpoint HTTP $status"
  if [[ $endpoint == */v2/ ]]; then [[ $status == 401 ]]; else [[ $status == 200 ]]; fi
done
[[ $1 == apply ]] || exit 0
existing=$(saved)
[[ -z $existing || $existing == "$block" ]] || { echo "Conflicting CoreDNS entry"; exit 1; }
addresses=$(getent ahostsv4 "$host" | awk '{print $1}' | sort -u || true)
[[ -z $addresses || $addresses == "$ip" ]] || { echo "Conflicting host address"; exit 1; }
if [[ -z $existing ]]; then
  python3 -c 'import json,sys;print(json.dumps(dict(apiVersion="v1",kind="ConfigMap",metadata=dict(name="coredns-custom",namespace="kube-system"),data={sys.argv[1]:sys.argv[2]})))' "$key" "$block" |
    dns apply --server-side --field-manager=gitlab-portal-test -f -
fi
if [[ -z $addresses ]] && ! grep -Fxq "$entry" /etc/hosts; then
  printf '\n%s\n' "$entry" | sudo tee -a /etc/hosts >/dev/null
fi
getent ahostsv4 "$host"
echo 'CoreDNS configuration submitted. Pod DNS still needs verification.'
