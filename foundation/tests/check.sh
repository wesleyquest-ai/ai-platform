#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
for script in platform-installer foundation/installer/{*.sh,remote/*.sh}; do
  bash -n "$script"
done
uv run --no-project --python 3.12 --with 'ansible-core>=2.20,<2.21' --with PyYAML bash -eu <<'CHECK'
python -B -m unittest discover -s foundation/tests
cd foundation
for playbook in ansible/playbooks/*.yaml installer/remote/access.yaml; do
  ansible-playbook -i inventories/development/hosts.example.yaml --syntax-check "$playbook"
done
CHECK
