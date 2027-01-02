#!/usr/bin/env bash
set -euo pipefail
umask 077
export PLATFORM_CLUSTER_ID=${PLATFORM_CLUSTER_ID-main}
[[ $PLATFORM_CLUSTER_ID =~ ^[a-z]([a-z0-9-]{0,61}[a-z0-9])?$ ]] || { echo 'Invalid PLATFORM_CLUSTER_ID' >&2; exit 2; }
mkdir -p "$HOME"
export PYTHONDONTWRITEBYTECODE=1
export ANSIBLE_HOST_KEY_CHECKING=True
mode=remote
if [[ ${1:-} == --local ]]; then
  mode=local
  shift
  inv=${PLATFORM_INVENTORY:?}
  cd "$(dirname "$0")/.."
else
  export ANSIBLE_SSH_ARGS='-o StrictHostKeyChecking=yes -o UserKnownHostsFile=/site/known_hosts -o BatchMode=yes'
  inv=/site/inventory.yaml
  cd /opt/platform
fi
# Resolve the same names used by the playbooks, including explicit overrides.
nodes=$(ansible-inventory -i "$inv" --list | python3 -c '
import json, re, sys
inventory = json.load(sys.stdin)
servers = inventory.get("k3s_servers", {}).get("hosts", [])
if len(servers) != 1:
    sys.exit("Expected exactly one K3s server")
for name in servers + inventory.get("k3s_agents", {}).get("hosts", []):
    v = inventory["_meta"]["hostvars"][name]
    if sys.argv[1] == "local" and name in servers:
        if v.get("ansible_connection") != "local":
            sys.exit("Local mode requires ansible_connection: local on the first server")
    elif v.get("ansible_connection", "ssh") != "ssh" or not v.get("ansible_user"):
        sys.exit("Set ansible_user and use SSH connections only")
    node = v.get("k3s_node_name", name)
    if not re.fullmatch("[a-z0-9][a-z0-9-]{0,62}", node):
        sys.exit("Invalid node name")
    print(node)
' "$mode")
mapfile -t names <<< "$nodes"
play() {
  local flags=()
  if [[ -n ${PLATFORM_SETTINGS_JSON:-} ]]; then
    flags+=(-e "$PLATFORM_SETTINGS_JSON")
  fi
  [[ ${check:-false} == false ]] || flags+=(--check)
  [[ ${ask:-} != --ask-become-pass ]] || flags+=(-K)
  ansible-playbook -i "$inv" "${flags[@]}" "$@"
}
command=$1
shift
case "$command" in
  preflight|install|node|access)
    if [[ $command == node ]]; then
      [[ ${1:-} == add && ${#names[@]} -gt 1 ]] || { echo 'Expected node add and worker inventory' >&2; exit 2; }
      shift
    fi
    if [[ $command == access ]]; then
      api=${1:?Provide the management IP or DNS name of the K3s server}
      shift
      [[ $api =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]*$ ]] || exit 2
    fi
    ask=
    check=false
    if [[ $mode == local ]]; then ask=--ask-become-pass; fi
    for arg in "$@"; do
      case $arg in
        --ask-become-pass) ask=$arg ;;
        --no-become-pass) [[ $mode == local ]] || exit 2; ask= ;;
        --check) [[ $mode == local ]] || exit 2; check=true ;;
        *) echo "Unsupported Ansible option: $arg" >&2; exit 2 ;;
      esac
    done
    if [[ $command == access ]]; then
      play installer/remote/access.yaml -e "platform_api_host=$api"
      cfg=/tmp/platform-admin.yaml
      test "$(kubectl --kubeconfig "$cfg" config view --minify -o jsonpath='{.clusters[0].cluster.server}')" = "https://$api:6443"
      kubectl --kubeconfig "$cfg" --request-timeout=15s get node "${names[0]}"
      tmp=$(mktemp /access/.config.XXXXXXXX)
      install -m 600 "$cfg" "$tmp"
      mv -T "$tmp" /access/kubeconfig
      exit 0
    fi
    play ansible/playbooks/preflight.yaml
    if [[ $command == install ]]; then play ansible/playbooks/install-k3s.yaml; fi
    if [[ $command == install && $check == true ]]; then
      echo 'Server check only. Worker registration requires a running API.'
      exit 0
    fi
    if [[ $command != preflight && ${#names[@]} -gt 1 ]]; then play ansible/playbooks/join-agents.yaml; fi
    ;;
  *)
    foundation_dir=$PWD
    phase_args=()
    if [[ $mode == local ]]; then
      cd "$PLATFORM_GITOPS"
      phase_args+=(--local)
      if [[ $command != verify && $command != status && ! ( $command == delivery && ${1:-} == --check ) ]]; then sudo k3s kubectl --request-timeout=15s get node "${names[0]}"; fi
    else
      cd /gitops
      export PLATFORM_KUBECONFIG=/site/kubeconfig KUBECONFIG=/site/kubeconfig
      export PLATFORM_CA=/pki/ca
      if [[ $command != delivery || ${1:-} != --check ]]; then
        kubectl --request-timeout=15s get node "${names[0]}"
      fi
    fi
    if [[ $command == delivery ]]; then
      exec python3 "$foundation_dir/installer/local/delivery.py" "$1" "$inv" "$foundation_dir" "${2:-}"
    fi
    if [[ $command == verify && ${1:-} == storage ]]; then
      [[ $# == 1 ]] || exit 2
      exec python3 clusters/$PLATFORM_CLUSTER_ID/scripts/storage/manage.py verify
    fi
    if [[ $command == storage ]]; then
      if [[ $# == 1 && $1 == --init ]]; then
        output=clusters/$PLATFORM_CLUSTER_ID/config/nfs.yaml
        if [[ $mode == remote ]]; then output=/output/nfs.yaml; fi
        exec python3 clusters/$PLATFORM_CLUSTER_ID/scripts/storage/manage.py init --nodes "${names[0]}" \
          --inventory "$inv" --foundation "$foundation_dir" --output "$output"
      fi
      [[ $# == 1 && ( $1 == --check || $1 == --install || $1 == --configure-firewall ) ]] || exit 2
      scripts=clusters/$PLATFORM_CLUSTER_ID/scripts
      if [[ $1 == --check && ! -e clusters/$PLATFORM_CLUSTER_ID/config/nfs.yaml ]]; then
        exec python3 "$scripts/storage/manage.py" local-check
      fi
      config=$(python3 "$scripts/storage/manage.py" check --nodes "${names[@]}")
      check=false
      if [[ $1 == --check ]]; then check=true; fi
      if [[ $mode == local ]]; then ask=--ask-become-pass; fi
      action=${1#--}
      if [[ $action == configure-firewall ]]; then
        action=configure
        echo "Managed NFS only: restrict inbound TCP 2049 on the selected server IPv4 to inventoried peers. Port 111 is unchanged."
      fi
      (cd "$foundation_dir"; play ansible/playbooks/workspace-storage.yaml -e "$config" -e "network_action=$action")
      if [[ $action == configure ]]; then exit 0; fi
      if [[ $check == true ]]; then echo "PASS storage preflight"; exit 0; fi
      if python3 -c 'import json,sys; sys.exit(not json.loads(sys.argv[1])["platform_nfs"]["install_driver"])' "$config"; then
        work=$(mktemp -d)
        trap 'rm -rf -- "$work"' EXIT
        if [[ ${PLATFORM_INSTALLATION_MODE:-online} == offline ]]; then
          cp platform/storage/nfs/csi-driver-nfs-4.13.6.tgz "$work/"
        else
          helm pull csi-driver-nfs --version 4.13.6 --destination "$work" \
            --repo https://raw.githubusercontent.com/kubernetes-csi/csi-driver-nfs/master/charts
        fi
        chart=$work/csi-driver-nfs-4.13.6.tgz
        echo "4b471fb134bfea4fcaa3dc3342a67acd646431b746c673c978327353db5d22da  $chart" | sha256sum -c -
        helm_cmd=(helm)
        if [[ $mode == local ]]; then
          sudo -v
          helm_cmd=(sudo -n helm --kubeconfig /etc/rancher/k3s/k3s.yaml)
        fi
        "${helm_cmd[@]}" install csi-driver-nfs "$chart" -n kube-system --wait --timeout 5m \
          -f platform/storage/nfs/values.yaml
      fi
      python3 "$scripts/storage/manage.py" install <<< "$config"
      exit 0
    fi
    if [[ $command == status ]]; then set -- status; command=verify; fi
    if [[ $command == verify ]]; then
      flags=()
      for name in "${names[@]}"; do flags+=(--node "$name"); done
      stage=platform
      if [[ $# -gt 0 && $1 != --* ]]; then stage=$1; shift; fi
      case $stage in status|k3s|platform|full) ;; *) exit 2 ;; esac
      if [[ $# -gt 0 ]]; then [[ $# == 2 && $1 == --revision && $stage != k3s ]] || exit 2; fi
      exec python3 clusters/$PLATFORM_CLUSTER_ID/scripts/verification/verify_platform.py --ca "${PLATFORM_CA_CERT:-$PLATFORM_CA/ca.crt}" --stage "$stage" "${flags[@]}" "$@"
    fi
    exec bash clusters/$PLATFORM_CLUSTER_ID/scripts/bootstrap.sh "${phase_args[@]}" "$command" "$@"
    ;;
esac
