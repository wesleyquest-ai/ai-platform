#!/usr/bin/env bash
set -euo pipefail
umask 077
export PLATFORM_CLUSTER_ID=${PLATFORM_CLUSTER_ID-main}
[[ $PLATFORM_CLUSTER_ID =~ ^[a-z]([a-z0-9-]{0,61}[a-z0-9])?$ ]] || { echo 'Invalid PLATFORM_CLUSTER_ID' >&2; exit 2; }
mode=remote
here=$(cd "$(dirname "$0")" && pwd)
api=12
case ${1:-} in
  --local|--remote) mode=${1#--}; shift ;;
esac
case ${1:-help} in
  help|-h|--help)
    echo 'platform-installer [--local|--remote] init | configure [--check] | config {show|validate} | plan [options] | doctor | dns {--plan|--check|--hosts} [--domain DOMAIN] [--ip IPv4] [--airflow] [--admin] [--host FQDN] | version | status | preflight | install | node add | access API_HOST | bootstrap | initial-password | delivery {--check|--apply|--verify|--rotate} [--ask-become-pass|--no-become-pass] | repo | database | projects | identity | sso | portal | storage {--init|--render|--check|--configure-firewall|--install} | verify [dns|https|k3s|platform|full|storage] | tls audit | tls status [SERVICE...] | tls renew SERVICE...'
    echo 'init, configure and dns are local only. See configure --help for installation choices. Local: use the source checkout and hosts.local.yaml. access is remote only.'
    echo 'Local Ansible: --check, --ask-become-pass (default), or --no-become-pass.'
    echo 'PLATFORM_CLUSTER_ID selects the GitOps cluster and Portal overlay (default main).'
    echo 'Optional: PLATFORM_INGRESS_IP for either mode. Remote also reads $PLATFORM_SITE/ingress-ip.txt.'
    exit 0 ;;
  config)
    [[ $# == 2 && ( $2 == show || $2 == validate ) ]] || exit 2
    ssh=false ;;
  plan) ssh=false ;;
  doctor) [[ $# == 1 ]] || exit 2; ssh=false ;;
  init|configure)
    [[ $mode == local ]] || { echo 'Use ./platform-installer init in the source checkout' >&2; exit 2; }
    ssh=true ;;
  storage)
    [[ $# == 2 ]] || exit 2
    case $2 in
      --init|--render|--check|--configure-firewall|--install) ;;
      *) echo "Use storage --init, --render, --check, --configure-firewall or --install" >&2; exit 2 ;;
    esac
    ssh=false ;;
  dns)
    [[ $mode == local ]] || { echo 'Use ./platform-installer dns in the source checkout' >&2; exit 2; }
    ssh=false ;;
  status|version) [[ $# == 1 ]] || exit 2; ssh=false ;;
  delivery)
    [[ ${2:-} =~ ^--(check|apply|verify|rotate)$ ]] || exit 2
    if [[ $# != 2 ]]; then
      [[ $# == 3 && ( $2 == --apply || $2 == --rotate ) && -n ${PLATFORM_DELIVERY_CA:-} &&
         ( $3 == --ask-become-pass || ( $mode == local && $3 == --no-become-pass ) ) ]] ||
        { echo 'Use sudo options only when applying or rotating a private CA.' >&2; exit 2; }
    fi
    for key in PLATFORM_DELIVERY_CA PLATFORM_DELIVERY_CREDENTIALS; do
      if [[ -n ${!key:-} ]]; then
        [[ -f ${!key} && ! -L ${!key} ]] || { echo "Expected a regular file: $key" >&2; exit 2; }
        export "$key=$(realpath "${!key}")"
      fi
    done
    ssh=false ;;
  preflight|install|node|access) ssh=true ;;
  tls)
    if [[ ${2:-} != audit && ${2:-} != status && ( ${2:-} != renew || $# -lt 3 ) ]]; then
      echo 'Use tls audit, tls status [SERVICE...] or tls renew SERVICE...' >&2
      exit 2
    fi
    ssh=false ;;
  bootstrap|initial-password|repo|database|projects|identity|sso|portal|verify) ssh=false ;;
  *) echo "Unknown command" >&2; exit 2 ;;
esac
diagnostic=false
case $1 in config|plan|doctor) diagnostic=true ;; esac
requested_mode=${PLATFORM_INSTALLATION_MODE:-}
unset PLATFORM_SETTINGS_JSON
apply_settings() {
  local -a selected
  mapfile -t selected <<< "$1"
  [[ ${#selected[@]} == 4 && ( ${selected[1]} == online || ${selected[1]} == offline ) ]] ||
    { echo "Invalid installer settings output" >&2; exit 1; }
  if [[ -n $requested_mode && $requested_mode != "${selected[1]}" ]]; then
    echo "PLATFORM_INSTALLATION_MODE differs from the inventory settings" >&2
    exit 1
  fi
  if [[ ! -v PLATFORM_INGRESS_IP && ${selected[0]} != - ]]; then
    export PLATFORM_INGRESS_IP=${selected[0]}
  fi
  export PLATFORM_SETTINGS_JSON=${selected[3]}
  export PLATFORM_INSTALLATION_MODE=${selected[1]} PLATFORM_TLS_PROVIDER=${selected[2]}
}

if [[ $mode == local ]]; then
  if [[ -z ${PLATFORM_INVENTORY:-} ]]; then
    PLATFORM_INVENTORY="$here/../inventories/$PLATFORM_CLUSTER_ID/hosts.local.yaml"
    legacy="$here/../inventories/development/hosts.local.yaml"
    if [[ $PLATFORM_CLUSTER_ID == main && ! -e $PLATFORM_INVENTORY && -f $legacy ]]; then
      PLATFORM_INVENTORY=$legacy
      echo 'Using legacy inventory. Move hosts.local.yaml to inventories/main when ready.' >&2
    fi
    export PLATFORM_INVENTORY
  fi
  if [[ -f $PLATFORM_INVENTORY ]]; then
    mapfile -tn 2 settings < "$PLATFORM_INVENTORY"
    if [[ ${settings[0]:-} == '# installer-gitops: '* ]]; then
      export PLATFORM_GITOPS="${PLATFORM_GITOPS:-${settings[0]#*: }}"
      if [[ ! -f $PLATFORM_INVENTORY.settings.local.yaml && ! -v PLATFORM_INGRESS_IP && ${settings[1]:-} == '# installer-ip: '?* ]]; then
        export PLATFORM_INGRESS_IP="${settings[1]#*: }"
      fi
    fi
  fi
  export PLATFORM_GITOPS="${PLATFORM_GITOPS:-$here/../../gitops}"
  if [[ ${settings[1]:-} == '# installer-tls: site' && ! -s "$PLATFORM_GITOPS/clusters/$PLATFORM_CLUSTER_ID/config/tls.yaml" ]]; then
    echo 'Restore the site config/tls.yaml before continuing' >&2
    exit 1
  fi
  if [[ $requested_mode == offline ]]; then
    export UV_OFFLINE=1
    case $1 in
      init|configure|version|dns) ;;
      *) [[ -s $PLATFORM_INVENTORY.settings.local.yaml ]] ||
           { echo "Local offline mode requires $PLATFORM_INVENTORY.settings.local.yaml" >&2; exit 1; } ;;
    esac
  fi
  # Respect generated offline settings even when uv must start the settings reader.
  if [[ -f $PLATFORM_INVENTORY.settings.local.yaml ]] &&
     grep -qx 'installation_mode: offline' "$PLATFORM_INVENTORY.settings.local.yaml"; then
    export UV_OFFLINE=1
  fi
  # Keep diagnostics available while migrating an incompatible GitOps checkout.
  if [[ $diagnostic == true || $1 == init || $1 == configure || ( -f $PLATFORM_INVENTORY.settings.local.yaml &&
        $1 != version && ( $1 != dns || " $* " == *" --hosts "* ) ) ]]; then
    runner=(python3)
    if ! python3 -c 'import yaml, sys; sys.exit(sys.version_info < (3, 12))' 2>/dev/null; then
      command -v uv >/dev/null || { echo "Install uv or activate Python 3.12 with PyYAML." >&2; exit 1; }
      runner=(uv run --no-project --python 3.12 --with PyYAML python)
    fi
    runner+=(-B "$here/local/init.py" "$api")
    if [[ $diagnostic == true || $1 == init || $1 == configure ]]; then
      exec "${runner[@]}" "$@"
    fi
    resolved=$("${runner[@]}" resolve)
    apply_settings "$resolved"
    scripts="$PLATFORM_GITOPS/clusters/$PLATFORM_CLUSTER_ID/scripts"
    if [[ $PLATFORM_INSTALLATION_MODE == offline ]]; then
      export UV_OFFLINE=1
      if [[ $1 == bootstrap || $1 == sso ]]; then
        grep -q PLATFORM_INSTALLATION_MODE "$scripts/bootstrap.sh" || { echo 'Update GitOps for offline Helm support.' >&2; exit 1; }
      fi
    fi

  fi
fi

revision() {
  local repo value
  repo=$(cd "$1" && pwd -P) || { echo unavailable; return; }
  if [[ ! -e $repo/.git ]]; then
    echo unversioned
  elif value=$(GIT_OPTIONAL_LOCKS=0 git -C "$repo" describe --always --tags --dirty); then
    echo "$value"
  elif value=$(git -C "$repo" rev-parse --short --verify HEAD); then
    echo "$value (working tree unknown)"
  else
    echo "Cannot read Git revision in $repo" >&2
    echo unavailable
  fi
}

if [[ $ssh == false || $1 == install ]]; then
  cluster="${PLATFORM_GITOPS:?Set PLATFORM_GITOPS}/clusters/$PLATFORM_CLUSTER_ID"
  actual=missing
  if [[ -f $cluster/installer-api ]]; then actual=$(<"$cluster/installer-api"); fi
  if [[ $1 == version ]]; then
    echo "Foundation $(revision "$here/../..") (installer API $api)"
    echo "Cluster ID $PLATFORM_CLUSTER_ID"
    echo "GitOps $(revision "$PLATFORM_GITOPS") (installer API $actual)"
    overlay=$PLATFORM_GITOPS/apps/portal/overlays/$PLATFORM_CLUSTER_ID/kustomization.yaml
    if [[ -f $overlay ]]; then awk '/- name:/ {name=$3; sub(".*/", "", name)} /newTag:/ {print name, "desired tag", $2}' "$overlay"; fi
  fi
  if [[ $api != "$actual" ]]; then
    echo "Incompatible GitOps installer API (expected $api, found $actual). Check PLATFORM_GITOPS and both revisions." >&2
    exit 1
  fi
  for file in config/domain.txt scripts/verification/verify_platform.py scripts/bootstrap.sh; do
    [[ -s $cluster/$file ]] || { echo "Incomplete GitOps checkout: missing $cluster/$file" >&2; exit 1; }
  done
  case $1 in
    bootstrap|identity|portal|tls|sso|install)
      [[ -s $cluster/config/tls.yaml ]] || { echo 'Prepare config/tls.yaml with init or configure (--admin-cidr CIDR or --no-admin-ip-restriction)' >&2; exit 1; } ;;
  esac
fi
if [[ $mode == remote ]]; then
  runtime=${RUNTIME:-docker}
  ref=${INSTALLER_IMAGE:-ai-platform-installer:dev}
  metadata=$("$runtime" image inspect --format '{{.Id}} {{index .Config.Labels "io.ai-platform.installer-api"}} {{index .Config.Labels "io.ai-platform.installer-delivery"}}' "$ref") ||
    { echo "Load or build the installer image before running remote commands" >&2; exit 1; }
  read -r image image_api image_delivery <<< "$metadata"
  if [[ ! $image =~ ^(sha256:)?[0-9a-f]{64}$ || $image_api != "$api" ]]; then
    echo "Incompatible installer image. Rebuild for installer API $api." >&2
    exit 1
  fi
  if [[ $1 == version || $1 == doctor ]]; then
    echo "Image $image (installer API $image_api)"
    if [[ $image_delivery == 1 ]]; then
      echo 'External delivery: supported'
    else
      echo 'External delivery: rebuild the remote installer image to enable it'
    fi
  fi
  if [[ $1 == delivery && $image_delivery != 1 ]]; then
    echo 'Missing external delivery support. Rebuild the remote installer image.' >&2
    exit 1
  fi
fi
if [[ $1 == version ]]; then
  echo 'Compatibility PASS (installer API)'
  exit 0
fi
if [[ $1 == dns ]]; then
  shift
  script="$here/local/dns_records.py"
  if [[ " $* " == *" --check "* ]] && ! python3 -c 'import dns.resolver' 2>/dev/null; then
    command -v uv >/dev/null || { echo 'DNS checks require dnspython or uv.' >&2; exit 1; }
    exec uv run --no-project --python 3.12 --with 'dnspython>=2.6,<3' python -B "$script" "$cluster" "$@"
  fi
  exec python3 -B "$script" "$cluster" "$@"
fi
select_workspace_storage() {
  [[ $1 == storage && ${2:-} == --install ]] || return 0
  python3 - "$cluster/config/storage.yaml" <<'PYTHON'
import re
import sys
from pathlib import Path

path = Path(sys.argv[1])
old = path.read_text()
new, count = re.subn(r"(?m)^(  workspace:\n    storageClass: )(local-path|nfs-workspace)$", r"\g<1>nfs-workspace", old)
if count != 1:
    sys.exit("Review storage.workspace.storageClass in storage.yaml before selecting nfs-workspace")
if old != new:
    with path.with_suffix(".yaml.new").open("x") as stream:
        stream.write(new)
    path.with_suffix(".yaml.new").replace(path)
print("Workspace storage set to nfs-workspace.")
PYTHON
}
if [[ $1 == storage && $2 == --render ]]; then
  script=$cluster/scripts/storage/manage.py
  if python3 -c 'import yaml' 2>/dev/null; then
    exec python3 -B "$script" "${2#--}"
  fi
  exec uv run --no-project --with PyYAML python -B "$script" "${2#--}"
fi
if [[ $mode == local ]]; then
  [[ $1 != access ]] || { echo 'access is remote only. Local uses sudo k3s kubectl.' >&2; exit 2; }
  [[ -f $here/run.sh ]] || { echo 'Local mode requires the ai-platform checkout.' >&2; exit 2; }
  unset PLATFORM_KUBECONFIG KUBECONFIG
  export PLATFORM_CA="${PLATFORM_CA:-$HOME/.local/share/ai-platform-issuer}"
  if [[ -v PLATFORM_INGRESS_IP ]]; then export PLATFORM_SERVICE_IP="$PLATFORM_INGRESS_IP"; else unset PLATFORM_SERVICE_IP; fi
  if [[ $ssh == false ]]; then
    PLATFORM_GITOPS=$(realpath "$PLATFORM_GITOPS")
  fi
  if [[ $1 == verify && ( ${2:-} == dns || ${2:-} == https ) ]]; then
    [[ $# == 2 ]] || exit 2
    exec python3 -B "$PLATFORM_GITOPS/clusters/$PLATFORM_CLUSTER_ID/scripts/verification/verify_platform.py" --stage "$2" \
      --ca "${PLATFORM_CA_CERT:-$PLATFORM_CA/ca.crt}"
  fi
  PLATFORM_INVENTORY=$(realpath "$PLATFORM_INVENTORY")
  [[ -s $PLATFORM_INVENTORY ]] || { echo "Missing inventory: $PLATFORM_INVENTORY" >&2; exit 1; }
  echo "Local inventory: $PLATFORM_INVENTORY" >&2
  if command -v ansible-playbook >/dev/null && command -v ansible-inventory >/dev/null &&
     python3 -c 'import yaml, ansible, sys; sys.exit(not ansible.__version__.startswith("2.20."))' 2>/dev/null; then
    bash "$here/run.sh" --local "$@"
    select_workspace_storage "$@"
    exit 0
  fi
  command -v uv >/dev/null || { echo 'Install uv or activate the Ansible 2.20 and PyYAML environment.' >&2; exit 1; }
  uv run --no-project --python 3.12 --with 'ansible-core>=2.20,<2.21' --with PyYAML \
    bash "$here/run.sh" --local "$@"
  select_workspace_storage "$@"
  exit 0
fi
site=$(realpath "${PLATFORM_SITE:?Set PLATFORM_SITE to the site directory}")
uid=$(id -u)
gid=$(id -g)
if (( uid == 0 )); then echo 'Run as a non-root management user' >&2; exit 1; fi
passwd=$(mktemp)
trap 'unlink "$passwd"' EXIT
printf 'root:x:0:0:root:/root:/bin/bash\ninstaller:x:%s:%s::/tmp/home:/bin/bash\n' "$uid" "$gid" > "$passwd"
opts=(--env PLATFORM_CLUSTER_ID --env PLATFORM_SECRETS_ENCRYPTED --rm -i --read-only --cap-drop ALL --security-opt no-new-privileges
      --tmpfs /tmp:rw,nosuid,nodev,mode=1777 --user "$uid:$gid" --env HOME=/tmp/home
      --mount "type=bind,src=$passwd,dst=/etc/passwd,readonly")
inventory="type=bind,src=$site/inventory.yaml,dst=/site/inventory.yaml,readonly"
profile=$site/inventory.yaml.settings.local.yaml
if [[ -f $profile || $diagnostic == true ]]; then
  [[ -s $profile ]] || { echo "Missing $profile" >&2; exit 1; }
  gitops=$(realpath "${PLATFORM_GITOPS:?Set PLATFORM_GITOPS}")
  diagnostic_opts=()
  if [[ $1 == doctor && -d $site/cert-manager ]]; then
    diagnostic_opts+=(--mount "type=bind,src=$site/cert-manager,dst=/usr/local/lib/k3s/cert-manager,readonly")
  fi
  reader=("$runtime" run "${opts[@]}" "${diagnostic_opts[@]}" --network none --mount "$inventory" --env PLATFORM_REMOTE=1
    --mount "type=bind,src=$profile,dst=/site/inventory.yaml.settings.local.yaml,readonly"
    --mount "type=bind,src=$gitops,dst=/gitops,readonly"
    --env PLATFORM_GITOPS=/gitops --env PLATFORM_INVENTORY=/site/inventory.yaml
    --entrypoint python3 "$image" -B /opt/platform/installer/local/init.py "$api")
  if [[ $diagnostic == true ]]; then "${reader[@]}" "$@"; exit 0; fi
  resolved=$("${reader[@]}" resolve)
  if [[ -f $site/ingress-ip.txt && ! -v PLATFORM_INGRESS_IP ]]; then
    PLATFORM_INGRESS_IP=$(<"$site/ingress-ip.txt")
    export PLATFORM_INGRESS_IP
  fi
  apply_settings "$resolved"
  opts+=(--env PLATFORM_SETTINGS_JSON --env PLATFORM_INSTALLATION_MODE --env PLATFORM_TLS_PROVIDER)
  if [[ $PLATFORM_INSTALLATION_MODE == offline && $PLATFORM_TLS_PROVIDER == internal_ca &&
         $1 == bootstrap ]]; then
    opts+=(--mount "type=bind,src=$site/cert-manager,dst=/usr/local/lib/k3s/cert-manager,readonly")
  fi
elif [[ $requested_mode == offline ]]; then
  echo "Remote offline mode requires $profile" >&2
  exit 1
fi

# Only service names used by this installation. Never remap SSH, Git, or the API.
service_hosts() {
  local ip zone label octet service
  local -a labels octets
  if [[ -v PLATFORM_INGRESS_IP ]]; then
    ip=$PLATFORM_INGRESS_IP
  elif [[ -e $site/ingress-ip.txt ]]; then
    ip=$(<"$site/ingress-ip.txt")
  else
    return 0
  fi
  if [[ ! $ip =~ ^(0|[1-9][0-9]{0,2})(\.(0|[1-9][0-9]{0,2})){3}$ ]]; then
    echo 'Expected one Traefik IPv4 address without scheme or port' >&2
    exit 2
  fi
  IFS=. read -ra octets <<< "$ip"
  for octet in "${octets[@]}"; do
    (( octet <= 255 )) || { echo 'Invalid Traefik IPv4 address' >&2; exit 2; }
  done
  zone=$(<"$gitops/clusters/$PLATFORM_CLUSTER_ID/config/domain.txt")
  IFS=. read -ra labels <<< "$zone"
  if [[ $zone == *. || $zone == *$'\n'* || ${#zone} -gt 242 || ${#labels[@]} -lt 2 || ${labels[-1]} =~ ^[0-9]+$ ]]; then
    echo 'Invalid domain.txt' >&2; exit 2
  fi
  for label in "${labels[@]}"; do
    [[ $label =~ ^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$ ]] || { echo 'Invalid domain.txt' >&2; exit 2; }
  done
  opts+=(--env "PLATFORM_SERVICE_IP=$ip" --add-host "$zone:$ip")
  for service in argocd grafana auth auth-admin airflow airflow.dev probe.ws probe.apps probe.dev.apps; do
    opts+=(--add-host "$service.$zone:$ip")
  done
  echo "Installer service mapping: $zone -> $ip (container only)" >&2
}
[[ ! -t 0 ]] || opts+=(-t)
[[ $runtime != podman ]] || opts+=(--userns=keep-id)
mount_ssh() {
  test -S "${SSH_AUTH_SOCK:?Load your SSH agent}" || { echo "Missing SSH agent socket" >&2; exit 1; }
  opts+=(--env SSH_AUTH_SOCK=/agent --mount "type=bind,src=$SSH_AUTH_SOCK,dst=/agent,readonly"
         --mount "type=bind,src=$site/known_hosts,dst=/site/known_hosts,readonly")
}
if [[ $ssh == true ]]; then
  opts+=(--mount "$inventory")
  mount_ssh
  if [[ $1 == access ]]; then
    mkdir -p "$site/access"
    opts+=(--mount "type=bind,src=$site/access,dst=/access")
  fi
else
  gitops=$(realpath "${PLATFORM_GITOPS:?Set PLATFORM_GITOPS to your GitOps checkout}")
  opts+=(--mount "type=bind,src=$gitops,dst=/gitops,readonly")
  service_hosts
  if [[ $1 == verify && ( ${2:-} == dns || ${2:-} == https ) ]]; then
    [[ $# == 2 ]] || exit 2
    if [[ $2 == https ]]; then
      opts+=(--mount "type=bind,src=${PLATFORM_CA_CERT:-$site/pki/ca/ca.crt},dst=/pki/ca/ca.crt,readonly")
    fi
    "$runtime" run "${opts[@]}" --entrypoint python3 "$image" -B \
      /gitops/clusters/$PLATFORM_CLUSTER_ID/scripts/verification/verify_platform.py --stage "$2" --ca /pki/ca/ca.crt
    exit 0
  fi
  opts+=(--mount "$inventory")
  if [[ $1 != delivery || ${2:-} != --check ]]; then
    opts+=(--mount "type=bind,src=$site/access/kubeconfig,dst=/site/kubeconfig,readonly")
  fi
  case $1 in
    bootstrap)
      mkdir -p "$site/pki"
      opts+=(--mount "type=bind,src=$site/pki,dst=/pki") ;;
    storage)
      if [[ $2 == --init ]]; then
        staging=$(mktemp -d)
        trap 'rm -rf -- "$staging"; unlink "$passwd"' EXIT
        opts+=(--mount "type=bind,src=$staging,dst=/output")
      fi
      mount_ssh ;;
    identity|portal|tls) opts+=(--mount "type=bind,src=$site/pki/ca/ca.crt,dst=/pki/ca/ca.crt,readonly") ;;
    projects)
      if [[ -f $gitops/clusters/$PLATFORM_CLUSTER_ID/config/tls.yaml && -f $site/pki/ca/intermediate.crt ]]; then
        for cert in ca.crt intermediate.crt; do
          opts+=(--mount "type=bind,src=$site/pki/ca/$cert,dst=/pki/ca/$cert,readonly")
        done
      fi ;;
    delivery)
      for key in PLATFORM_DELIVERY_CA PLATFORM_DELIVERY_CREDENTIALS; do
        if [[ -n ${!key:-} ]]; then
          opts+=(--mount "type=bind,src=${!key},dst=/site/$key,readonly" --env "$key=/site/$key")
        fi
      done
      if [[ -n ${PLATFORM_DELIVERY_CA:-} && ( $2 == --apply || $2 == --rotate ) ]]; then
        mount_ssh
      fi ;;
    database|repo|initial-password) ;;
    verify) if [[ ${2:-platform} != k3s && ${2:-platform} != storage ]]; then
        opts+=(--mount "type=bind,src=$site/pki/ca/ca.crt,dst=/pki/ca/ca.crt,readonly")
      fi ;;
    sso) opts+=(--mount "type=bind,src=$site/pki/ca/ca.crt,dst=/pki/ca/ca.crt,readonly") ;;
  esac
fi
"$runtime" run "${opts[@]}" --entrypoint /bin/bash "$image" /opt/platform/installer/run.sh "$@"
if [[ $1 == storage && $2 == --init && -f $staging/nfs.yaml ]]; then
  (set -C; cat "$staging/nfs.yaml" > "$gitops/clusters/$PLATFORM_CLUSTER_ID/config/nfs.yaml")
fi
select_workspace_storage "$@"
