#!/usr/bin/env bash
set -euo pipefail
docker run --rm --network none --cap-drop ALL --security-opt no-new-privileges \
  --entrypoint sh "${1:?Provide the editor image}" -ec '
    test "$(id -u)" = 1000
    test "$(id -g)" = 1000
    test "$(id -un):$(id -gn)" = workspace:workspace
    test "$USER:$HOME:$PWD" = workspace:/home/workspace:/home/workspace
    test "$(getent passwd 1000 | cut -d: -f6)" = "$HOME"
    python3 -c "import ssl, sqlite3, ctypes, venv"
    git --version
    uv --version
    uv venv --offline --no-python-downloads --python /usr/local/bin/python /tmp/check-venv
    start-fastapi "" --auth none --bind-addr 127.0.0.1:8080 --disable-telemetry \
      --disable-update-check /home/workspace &
    curl -fsS --retry 10 --retry-connrefused --retry-delay 1 http://127.0.0.1:8080/healthz
    test -f fastapi/.github/workflows/image.yaml
    test -f fastapi/uv.lock
    test "$(git -C fastapi branch --show-current)" = main
    echo "# local edit" >> fastapi/app/main.py
    start-fastapi "" --version
    grep -qx "# local edit" fastapi/app/main.py
  '
