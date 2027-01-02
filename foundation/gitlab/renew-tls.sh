#!/usr/bin/env bash
# Request only a leaf certificate. The existing server key stays on the GitLab host.
set -euo pipefail
cd "$(dirname "$0")"
source ./read-setting.sh
host=$(setting GITLAB_HOST)
home=$(setting GITLAB_HOME /srv/gitlab)
ip=$(setting GITLAB_BIND_IP)
web=$(setting GITLAB_HTTPS_PORT 8443)
registry=$(setting GITLAB_REGISTRY_PORT 5050)
[[ $ip =~ ^[0-9.]+$ && $web =~ ^[0-9]+$ && $registry =~ ^[0-9]+$ ]]
ca=${GITLAB_CA_FILE:-"$HOME/.local/share/ai-platform-issuer/ca.crt"}
issuer=${GITLAB_ISSUER:-platform-internal-ca}
ns=${GITLAB_REQUEST_NAMESPACE:-cert-manager}
days=${GITLAB_CERT_DAYS:-90}
[[ $host =~ ^[a-z0-9]([a-z0-9.-]+)[a-z0-9]$ && $home == /* && -r $ca ]]
[[ $issuer =~ ^[a-z0-9.-]+$ && $ns =~ ^[a-z0-9-]+$ && $days =~ ^[1-9][0-9]{0,2}$ ]]
openssl x509 -in "$ca" -noout -ext basicConstraints | grep -q 'CA:TRUE'
server=$(docker ps -q --filter label=com.docker.compose.project=gitlab --filter label=com.docker.compose.service=gitlab)
[[ -n $server && $server != *$'\n'* ]]
tls=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/run/gitlab-tls"}}{{.Source}}{{end}}{{end}}' "$server")
[[ $tls == "$home/tls" ]]
image=$(docker inspect -f '{{.Image}}' "$server")
identity=()
case ${1:-} in
  --if-due|--renew)
    ns=gitlab-tls
    identity=(--as=system:serviceaccount:gitlab-tls:gitlab-renewal) ;;
  "") ;;
  *) exit 2 ;;
esac
kube() { kubectl "${identity[@]}" -n "$ns" "$@"; }
served() {
  local port=$1 observed
  observed=$(timeout 8 openssl s_client -connect "$ip:$port" -servername "$host" </dev/null 2>/dev/null |
    openssl x509 -noout -fingerprint -sha256) || return 1
  [[ $observed == "$expected" ]]
}
tmp=$(mktemp -d)
request=""
update() {
  docker run --rm --network none -i --mount "type=bind,src=$tls,dst=/tls" --entrypoint sh "$image" -ec '
    umask 022
    cd /tls
    file=$(mktemp .gitlab-crt.XXXXXXXX)
    trap '\''rm -f "$file"'\'' EXIT
    cat >"$file"
    openssl x509 -in "$file" -noout
    test "$(openssl x509 -in "$file" -pubkey -noout)" = "$(openssl pkey -in gitlab.key -pubout)"
    chmod 644 "$file"
    mv -f "$file" gitlab.crt
  ' || return 1
  docker exec "$server" gitlab-ctl hup nginx
}
cleanup() {
  if [[ -n $request ]]; then kube delete "$request" --ignore-not-found --timeout=30s; fi
  rm -rf -- "$tmp"
}
trap cleanup EXIT
docker exec "$server" cat /run/gitlab-tls/gitlab.crt >"$tmp/old"
openssl x509 -in "$tmp/old" -noout -checkhost "$host" | grep -q 'does match'
if [[ ${1:-} == --if-due ]] && openssl x509 -in "$tmp/old" -noout -checkend 2592000; then
  expected=$(openssl x509 -in "$tmp/old" -noout -fingerprint -sha256)
  served "$web" && served "$registry" || exit 1
  bash test-dns.sh check
  exit 0
fi
docker exec "$server" openssl req -new -sha256 -key /run/gitlab-tls/gitlab.key \
  -subj "/" -addext "subjectAltName=DNS:$host" >"$tmp/csr"
request=$(kube create -f - -o name <<EOF
apiVersion: cert-manager.io/v1
kind: CertificateRequest
metadata:
  generateName: gitlab-https-
spec:
  issuerRef:
    name: $issuer
    kind: ClusterIssuer
  duration: $((days * 24))h
  usages: ["digital signature", "key encipherment", "server auth"]
  request: $(base64 -w0 <"$tmp/csr")
EOF
)
echo "Review $ns/$request for $host ($days days). Waiting for issuer approval."
openssl dgst -sha256 "$tmp/csr"
kube wait --for=condition=Ready "$request" --timeout=10m
kube get "$request" -o jsonpath='{.status.certificate}' | base64 -d >"$tmp/chain"
openssl verify -purpose sslserver -verify_hostname "$host" -CAfile "$ca" -untrusted "$tmp/chain" "$tmp/chain"
openssl x509 -in "$tmp/chain" -noout -dates -checkend 86400
expected=$(openssl x509 -in "$tmp/chain" -noout -fingerprint -sha256)
if ! update <"$tmp/chain"; then
  update <"$tmp/old"
  exit 1
fi
for attempt in {1..12}; do
  if served "$web" && served "$registry" && GITLAB_CA_FILE="$ca" bash test-dns.sh check; then exit 0; fi
  sleep 2
done
echo "TLS checks failed. Restoring the previous certificate." >&2
update <"$tmp/old"
exit 1
