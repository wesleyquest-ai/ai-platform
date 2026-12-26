#!/usr/bin/env bash
# Run in the IDE terminal or pipe into a disposable editor container.
set -euo pipefail
root=$(mktemp -d)
trap '[[ -z ${server:-} ]] || kill "$server" 2>/dev/null || true; rm -rf -- "$root"' EXIT
cd "$root"
git --version
curl --version | head -1
uv --version
python --version
export GIT_TERMINAL_PROMPT=0
git clone https://github.com/pypa/sampleproject.git sample
git init -q --bare local.git
git -C sample push "$root/local.git" HEAD:refs/heads/main
echo "PASS public HTTPS clone and local push"
uv venv --no-python-downloads --python /usr/local/bin/python
uv pip install --no-cache fastapi uvicorn
cat >main.py <<'PY'
from fastapi import FastAPI

app = FastAPI()

@app.get("/")
def health():
    return {"status": "ok"}
PY
.venv/bin/python -m uvicorn main:app --host 127.0.0.1 --port 0 >server.log 2>&1 &
server=$!
for attempt in {1..50}; do
  url=$(grep -Eo 'http://127.0.0.1:[0-9]+' server.log || true)
  if [[ -n $url ]] && [[ $(curl -fsS --max-time 2 "$url/") == '{"status":"ok"}' ]]; then
    echo "PASS FastAPI localhost"
    exit 0
  fi
  sleep .2
done
cat server.log >&2
exit 1
