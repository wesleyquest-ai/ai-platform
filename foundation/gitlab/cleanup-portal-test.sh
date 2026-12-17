#!/usr/bin/env bash
# Run on the GitLab/K3s test host after verifying the portal.
set -euo pipefail
cd "$(dirname "$0")"
group=${1:?Usage: bash cleanup-portal-test.sh GROUP GITOPS_SHA}
revision=${2:?Supply the full GitLab GitOps SHA}
[[ $group =~ ^[a-zA-Z0-9_./-]+$ && $revision =~ ^[a-f0-9]{40}$ ]] || exit 2
kube() { sudo k3s kubectl --request-timeout=15s "$@"; }
baseline() {
  kube -n argocd get applications.argoproj.io onprem-portal-dev \
    -o 'jsonpath={.status.sync.status}{" "}{.status.health.status}{" "}{.status.sync.revision}'
}
before=$(baseline)
[[ $before == "Synced Healthy "* ]] || { echo "Check existing portal: $before"; exit 1; }
test_rev=$(kube -n argocd get applications.argoproj.io gitlab-portal-test --ignore-not-found -o jsonpath='{.spec.source.targetRevision}')
[[ -z $test_rev || $test_rev == "$revision" ]] || { echo 'Different test revision. Stopping.'; exit 1; }
python3 test-portal.py remove --group "$group"
for attempt in {1..60}; do
  ns=$(kube get namespace portal-gitlab-test --ignore-not-found -o name)
  resources=$(kube -n argocd get applications.argoproj.io/gitlab-portal-test appprojects.argoproj.io/gitlab-portal-test secret/gitlab-portal-test --ignore-not-found -o name)
  if [[ -z $ns$resources ]]; then break; fi
  sleep 2
done
[[ -z $ns$resources ]] || { echo 'Test resources still terminating. Rerun after deletion.'; exit 1; }
echo 'Revoking read-only deploy tokens for this test ...'
sudo docker compose exec -T -e "TEST_GROUP=$group" -e "TEST_REV=$revision" gitlab gitlab-rails runner '
  name="portal-gitlab-test-"+ENV.fetch("TEST_REV")[0,8]
  %w[ai-platform gitops].each do |path|
    project=Project.find_by_full_path(ENV.fetch("TEST_GROUP")+"/"+path)
    raise "Missing GitLab project" unless project
    scope=path=="gitops" ? "read_repository" : "read_registry"
    project.deploy_tokens.where(name:name,revoked:false).each do |token|
      raise "Unexpected token scopes" unless token.scopes.map(&:to_s)==[scope]
      token.revoke!
      raise "Revocation failed" unless token.reload.revoked?
      puts "Revoked #{path} test token"
    end
  end'
bash test-trust.sh remove
bash test-dns.sh remove
after=$(baseline)
echo "onprem-portal-dev: $after"
[[ $after == "$before" ]] || { echo 'Baseline changed. Check the existing portal.'; exit 1; }
echo 'Test cleanup complete'
