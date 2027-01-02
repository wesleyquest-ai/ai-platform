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
    test -f fastapi/.gitlab-ci.yml
    test -f fastapi/tests/publish_dev.py
    test -f fastapi/uv.lock
    test "$(git -C fastapi branch --show-current)" = main
    (
      cd fastapi
      uv sync --locked --offline --no-python-downloads
      .venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000 --root-path /proxy/8000 &
      server=$!
      uv run --offline --locked python tests/test_api.py
      curl -fsS http://127.0.0.1:8080/proxy/8000/docs | grep -q /proxy/8000/openapi.json
      kill "$server"
    )
    echo "# local edit" >> fastapi/app/main.py
    start-fastapi "" --version
    grep -qx "# local edit" fastapi/app/main.py
  '
