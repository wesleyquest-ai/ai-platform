#!/usr/bin/env bash
# Install on the GitLab host after reviewing the target K3s cluster.
set -euo pipefail
cd "$(dirname "$0")"
source ./read-setting.sh
host=$(setting GITLAB_HOST)
[[ $EUID == 0 && $host =~ ^[a-z0-9]+([.-][a-z0-9]+)+$ ]]
export KUBECONFIG=${KUBECONFIG:-/etc/rancher/k3s/k3s.yaml}
ca=${GITLAB_CA_FILE:?Set the trusted root CA path}
target=/etc/ai-platform/gitlab-tls
export GITLAB_CA_FILE=$ca
bash test-dns.sh check
kubectl wait clusterissuer/platform-internal-ca --for=condition=Ready --timeout=30s
kubectl apply -f - <<EOF
apiVersion: v1
kind: Namespace
metadata:
  name: gitlab-tls
---
apiVersion: v1
kind: ServiceAccount
metadata:
  name: gitlab-renewal
  namespace: gitlab-tls
automountServiceAccountToken: false
---
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
  name: gitlab-renewal
  namespace: gitlab-tls
rules:
- apiGroups: [cert-manager.io]
  resources: [certificaterequests]
  verbs: [create, get, list, watch, delete]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata:
  name: gitlab-renewal
  namespace: gitlab-tls
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: Role
  name: gitlab-renewal
subjects:
- kind: ServiceAccount
  name: gitlab-renewal
  namespace: gitlab-tls
---
apiVersion: policy.cert-manager.io/v1alpha1
kind: CertificateRequestPolicy
metadata:
  name: platform-gitlab
spec:
  selector:
    issuerRef:
      group: cert-manager.io
      kind: ClusterIssuer
      name: platform-internal-ca
    namespace:
      matchNames: [gitlab-tls]
  allowed:
    dnsNames:
      required: true
      values: ["$host"]
      validations:
      - rule: 'self == "$host"'
    isCA: false
    usages: [digital signature, key encipherment, server auth]
  constraints:
    maxDuration: 2160h
    privateKey:
      algorithm: RSA
      minSize: 2048
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata:
  name: gitlab-renewal
rules:
- apiGroups: [policy.cert-manager.io]
  resources: [certificaterequestpolicies]
  resourceNames: [platform-gitlab]
  verbs: [use]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata:
  name: gitlab-renewal
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: ClusterRole
  name: gitlab-renewal
subjects:
- kind: ServiceAccount
  name: gitlab-renewal
  namespace: gitlab-tls
EOF
kubectl wait certificaterequestpolicy/platform-gitlab --for=condition=Ready --timeout=60s
install -d -m 700 "$target"
install -m 600 read-setting.sh test-dns.sh renew-tls.sh "$target/"
install -m 600 "$ca" "$target/ca.crt"
umask 077
grep -E '^GITLAB_(HOME|HOST|BIND_IP|HTTPS_PORT|REGISTRY_PORT)=' .env >"$target/.env"
cat >"$target/run" <<EOF
#!/bin/bash
set -euo pipefail
cd "$target"
export KUBECONFIG=$(printf %q "$KUBECONFIG") GITLAB_CA_FILE="$target/ca.crt"
exec flock -n "$target/lock" bash renew-tls.sh "\${1:---if-due}"
EOF
chmod 700 "$target/run"
"$target/run"
cat >"$target/schedule" <<EOF
SHELL=/bin/bash
PATH=/usr/local/bin:/usr/bin:/bin
17 3 * * * root set -o pipefail; $target/run 2>&1 | logger -t gitlab-tls || logger -p daemon.err -t gitlab-tls 'Renewal failed'
EOF
install -m 644 "$target/schedule" /etc/cron.d/ai-platform-gitlab-tls
