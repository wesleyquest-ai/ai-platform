#!/usr/bin/env bash
# Run on the first K3s server. Never print kubeconfig or registry credentials.
set -eu
cd "$(dirname "$0")"
source ./read-setting.sh
host=$(setting GITLAB_HOST)
web=$(setting GITLAB_HTTPS_PORT 8443)
registry=$(setting GITLAB_REGISTRY_PORT 5050)
home=$(setting GITLAB_HOME /srv/gitlab)
[[ $host =~ ^[a-zA-Z0-9.-]+$ && $registry =~ ^[0-9]+$ && $web =~ ^[0-9]+$ && $home = /* ]] || {
  echo 'Check GITLAB_HOST, ports and GITLAB_HOME in foundation/gitlab/.env'; exit 1;
}
kube() { sudo k3s kubectl --request-timeout=10s "$@"; }
echo '== K3s =='
kube get nodes -o 'custom-columns=NODE:.metadata.name,ARCH:.status.nodeInfo.architecture,VERSION:.status.nodeInfo.kubeletVersion'
kube -n argocd get application onprem-portal-dev -o 'custom-columns=APP:.metadata.name,SYNC:.status.sync.status,HEALTH:.status.health.status,REVISION:.status.sync.revision'
kube -n argocd get deployments -l app.kubernetes.io/name=argocd-repo-server
echo '== Existing test resources (empty is expected) =='
kube get namespace portal-gitlab-test --ignore-not-found -o name
for kind in applications.argoproj.io appprojects.argoproj.io; do
  kube -n argocd get "$kind" gitlab-portal-test --ignore-not-found -o name
done
echo '== GitLab DNS and TLS on this node =='
getent ahostsv4 "$host" | awk 'NR==1{print "DNS:",$1}'
if ! getent ahostsv4 "$host" >/dev/null; then echo 'DNS: unresolved'; fi
for endpoint in "$web/users/sign_in" "$registry/v2/"; do
  sudo curl -q --noproxy '*' --cacert "$home/tls/gitlab.crt" --max-time 8 -sS -o /dev/null \
    -w "$endpoint HTTP %{http_code}\n" "https://$host:$endpoint" || echo 'Connection or certificate check failed'
done
if sudo grep -Fq -- "$host:$registry" /etc/rancher/k3s/registries.yaml 2>/dev/null; then
  echo 'K3s registry entry: found'
else
  echo 'K3s registry entry: absent'
fi
kube -n argocd get configmap argocd-tls-certs-cm -o 'go-template={{range $key, $value := .data}}{{println $key}}{{end}}' |
  grep -Fxq -- "$host" && echo 'Argo CD certificate entry: found' || echo 'Argo CD certificate entry: not confirmed'
