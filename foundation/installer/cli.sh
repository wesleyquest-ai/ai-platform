#!/usr/bin/env bash
set -euo pipefail
umask 077
mode=remote
here=$(cd "$(dirname "$0")" && pwd)
api=4
case ${1:-} in
  --local|--remote) mode=${1#--}; shift ;;
esac
case ${1:-help} in
  help|-h|--help)
    echo 'platform-installer [--local|--remote] init | version | status | preflight | install | node add | access API_HOST | bootstrap | initial-password | repo | projects | identity | sso | portal | storage {--init|--render|--check|--configure-firewall|--install} | coder {--check|--prepare|--deploy|--activate|--connect PROJECT IMAGE@sha256:DIGEST [PULL_SECRET]} | verify [dns|https|k3s|platform|coder|storage] | tls SERVICE...'
    echo 'init is local only. Local: use the source checkout and hosts.local.yaml. access is remote only.'
    echo 'Local Ansible: --check, --ask-become-pass (default), or --no-become-pass.'
    echo 'Optional: PLATFORM_INGRESS_IP for either mode. Remote also reads $PLATFORM_SITE/ingress-ip.txt.'
    exit 0 ;;
  init)
    [[ $mode == local && $# == 1 ]] || { echo 'Use ./platform-installer init in the source checkout' >&2; exit 2; }
    ssh=true ;;
  storage)
    [[ $# == 2 ]] || exit 2
    case $2 in
      --init|--render|--check|--configure-firewall|--install) ;;
      *) echo "Use storage --init, --render, --check, --configure-firewall or --install" >&2; exit 2 ;;
    esac
    ssh=false ;;
  coder)
    if [[ ${2:-} == --connect ]]; then
      [[ $# == 4 || $# == 5 ]] && [[ $3 =~ ^project-[a-z0-9-]+$ && $4 =~ ^[a-z0-9][a-z0-9._:/-]*@sha256:[0-9a-f]{64}$ ]] ||
        { echo 'Use coder --connect PROJECT IMAGE@sha256:DIGEST [PULL_SECRET]' >&2; exit 2; }
    else
      [[ $# == 2 ]] || exit 2
    fi
    case $2 in
      --connect) shift 2; set -- coder-connect "$@" ;;
      --check) set -- verify coder-preflight ;;
      --prepare) set -- coder-prepare ;;
      --deploy) set -- coder-deploy ;;
      --activate) set -- coder-activate ;;
      *) exit 2 ;;
    esac
    ssh=false ;;
  status|version) [[ $# == 1 ]] || exit 2; ssh=false ;;
  preflight|install|node|access) ssh=true ;;
  bootstrap|initial-password|repo|projects|identity|sso|portal|verify|tls) ssh=false ;;
  *) echo "Unknown command" >&2; exit 2 ;;
esac
if [[ $mode == local ]]; then
  export PLATFORM_INVENTORY="${PLATFORM_INVENTORY:-$here/../inventories/development/hosts.local.yaml}"
  if [[ -f $PLATFORM_INVENTORY ]]; then
    mapfile -tn 2 settings < "$PLATFORM_INVENTORY"
    if [[ ${settings[0]:-} == '# installer-gitops: '* ]]; then
      export PLATFORM_GITOPS="${PLATFORM_GITOPS:-${settings[0]#*: }}"
      if [[ ! -v PLATFORM_INGRESS_IP && ${settings[1]:-} == '# installer-ip: '?* ]]; then
        export PLATFORM_INGRESS_IP="${settings[1]#*: }"
      fi
    fi
  fi
  export PLATFORM_GITOPS="${PLATFORM_GITOPS:-$here/../../gitops}"
  if [[ $1 == init ]]; then
    if python3 -c 'import yaml, sys; sys.exit(sys.version_info < (3, 12))' 2>/dev/null; then
      exec python3 -B "$here/local/init.py" "$api"
    fi
    command -v uv >/dev/null || { echo "Install uv or activate Python 3.12 with PyYAML." >&2; exit 1; }
    exec uv run --no-project --python 3.12 --with PyYAML python -B "$here/local/init.py" "$api"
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
  cluster="${PLATFORM_GITOPS:?Set PLATFORM_GITOPS}/clusters/onprem"
  actual=missing
  if [[ -f $cluster/installer-api ]]; then actual=$(<"$cluster/installer-api"); fi
  if [[ $1 == version ]]; then
    echo "Foundation $(revision "$here/../..") (installer API $api)"
    echo "GitOps $(revision "$PLATFORM_GITOPS") (installer API $actual)"
    overlay=$PLATFORM_GITOPS/apps/portal/overlays/development/kustomization.yaml
    if [[ -f $overlay ]]; then awk '/- name:/ {name=$3; sub(".*/", "", name)} /newTag:/ {print name, "desired tag", $2}' "$overlay"; fi
  fi
  if [[ $api != "$actual" ]]; then
    echo "Incompatible GitOps installer API (expected $api, found $actual). Check PLATFORM_GITOPS and both revisions." >&2
    exit 1
  fi
  for file in domain.txt scripts/verification/verify-platform.py scripts/bootstrap.sh; do
    [[ -s $cluster/$file ]] || { echo "Incomplete GitOps checkout: missing $cluster/$file" >&2; exit 1; }
  done
  if [[ $1 == version ]]; then echo 'Compatibility PASS (installer API)'; exit 0; fi
fi
if [[ $1 == coder-connect ]]; then
  # Use the server's pinned CLI without installing it or persisting credentials.
  digest=$(awk '$1=="digest:" {print $2; exit}' "$PLATFORM_GITOPS/platform/workspace/coder/values-common.yaml")
  [[ $digest =~ ^sha256:[0-9a-f]{64}$ ]] || { echo 'Missing Coder image digest' >&2; exit 1; }
  coder_dir=$(mktemp -d)
  trap 'rm -f -- "$coder_dir/coder"; rmdir "$coder_dir"' EXIT
  "${RUNTIME:-docker}" run --rm --network none --entrypoint /bin/cat \
    "ghcr.io/coder/coder@$digest" /opt/coder > "$coder_dir/coder"
  chmod 700 "$coder_dir/coder"
  export PLATFORM_CODER_CLI="$coder_dir/coder"
fi
select_workspace_storage() {
  [[ $1 == storage && ${2:-} == --install ]] || return 0
  python3 - "$cluster/storage.yaml" <<'PYTHON'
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
print("New Coder template registrations use nfs-workspace. Existing homes and databases are unchanged.")
PYTHON
}
if [[ $1 == storage && $2 == --render ]]; then
  script=$cluster/scripts/storage.py
  if python3 -c 'import yaml' 2>/dev/null; then
    exec python3 -B "$script" "${2#--}"
  fi
  exec uv run --no-project --with PyYAML python -B "$script" "${2#--}"
fi
if [[ $mode == local ]]; then
  [[ $1 != access ]] || { echo 'access is remote only. Local uses sudo k3s kubectl.' >&2; exit 2; }
  [[ -f $here/run.sh ]] || { echo 'Local mode requires the ai-platform checkout.' >&2; exit 2; }
  unset PLATFORM_KUBECONFIG KUBECONFIG
  export PLATFORM_CA="${PLATFORM_CA:-$HOME/.local/share/ai-platform-ca}"
  if [[ -v PLATFORM_INGRESS_IP ]]; then export PLATFORM_SERVICE_IP="$PLATFORM_INGRESS_IP"; else unset PLATFORM_SERVICE_IP; fi
  if [[ $ssh == false ]]; then
    PLATFORM_GITOPS=$(realpath "$PLATFORM_GITOPS")
  fi
  if [[ $1 == verify && ( ${2:-} == dns || ${2:-} == https ) ]]; then
    [[ $# == 2 ]] || exit 2
    exec python3 -B "$PLATFORM_GITOPS/clusters/onprem/scripts/verification/verify-platform.py" --stage "$2" \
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
runtime=${RUNTIME:-docker}
uid=$(id -u)
gid=$(id -g)
if (( uid == 0 )); then echo 'Run as a non-root management user' >&2; exit 1; fi
passwd=$(mktemp)
trap 'unlink "$passwd"; if [[ -n ${coder_dir:-} && $1 == coder-connect ]]; then rm -f -- "$coder_dir/coder"; rmdir "$coder_dir"; fi' EXIT
printf 'root:x:0:0:root:/root:/bin/bash\ninstaller:x:%s:%s::/tmp/home:/bin/bash\n' "$uid" "$gid" > "$passwd"
opts=(--rm -i --read-only --cap-drop ALL --security-opt no-new-privileges
      --tmpfs /tmp:rw,nosuid,nodev,mode=1777 --user "$uid:$gid" --env HOME=/tmp/home
      --mount "type=bind,src=$passwd,dst=/etc/passwd,readonly")
inventory="type=bind,src=$site/inventory.yaml,dst=/site/inventory.yaml,readonly"
image=${INSTALLER_IMAGE:-ai-platform-installer:dev}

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
  zone=$(<"$gitops/clusters/onprem/domain.txt")
  IFS=. read -ra labels <<< "$zone"
  if [[ $zone == *. || $zone == *$'\n'* || ${#zone} -gt 242 || ${#labels[@]} -lt 2 || ${labels[-1]} =~ ^[0-9]+$ ]]; then
    echo 'Invalid domain.txt' >&2; exit 2
  fi
  for label in "${labels[@]}"; do
    [[ $label =~ ^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$ ]] || { echo 'Invalid domain.txt' >&2; exit 2; }
  done
  for service in argocd grafana auth auth-admin portal coder; do
    opts+=(--add-host "$service.$zone:$ip")
  done
  echo "Installer service mapping: $zone -> $ip (container only)" >&2
}
[[ ! -t 0 ]] || opts+=(-t)
[[ $runtime != podman ]] || opts+=(--userns=keep-id)
if [[ $ssh == true ]]; then
  test -S "${SSH_AUTH_SOCK:?Load your SSH agent}"
  opts+=(--mount "$inventory" --env SSH_AUTH_SOCK=/agent --mount "type=bind,src=$SSH_AUTH_SOCK,dst=/agent,readonly"
         --mount "type=bind,src=$site/known_hosts,dst=/site/known_hosts,readonly")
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
      /gitops/clusters/onprem/scripts/verification/verify-platform.py --stage "$2" --ca /pki/ca/ca.crt
    exit 0
  fi
  opts+=(--mount "$inventory" --mount "type=bind,src=$site/access/kubeconfig,dst=/site/kubeconfig,readonly")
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
      test -S "${SSH_AUTH_SOCK:?Load your SSH agent}"
      opts+=(--env SSH_AUTH_SOCK=/agent --mount "type=bind,src=$SSH_AUTH_SOCK,dst=/agent,readonly"
             --mount "type=bind,src=$site/known_hosts,dst=/site/known_hosts,readonly") ;;
    identity|portal|coder-prepare|tls) opts+=(--mount "type=bind,src=$site/pki/ca,dst=/pki/ca,readonly") ;;
    projects|repo|initial-password) ;;
    verify) if [[ ${2:-platform} != k3s && ${2:-platform} != storage ]]; then
        opts+=(--mount "type=bind,src=$site/pki/ca/ca.crt,dst=/pki/ca/ca.crt,readonly")
      fi ;;
    coder-connect) opts+=(--mount "type=bind,src=$PLATFORM_CODER_CLI,dst=/opt/coder,readonly" --env PLATFORM_CODER_CLI=/opt/coder) ;;
    sso|coder-deploy|coder-activate) opts+=(--mount "type=bind,src=$site/pki/ca/ca.crt,dst=/pki/ca/ca.crt,readonly") ;;
  esac
fi
"$runtime" run "${opts[@]}" --entrypoint /bin/bash "$image" /opt/platform/installer/run.sh "$@"
if [[ $1 == storage && $2 == --init && -f $staging/nfs.yaml ]]; then
  (set -C; cat "$staging/nfs.yaml" > "$gitops/clusters/onprem/nfs.yaml")
fi
select_workspace_storage "$@"
