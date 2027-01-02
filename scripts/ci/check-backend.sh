#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../portal/backend"
: "${TEST_DATABASE_URL:?Provide a dedicated test PostgreSQL database}"
uv run --locked ruff check .
uv run --locked ruff format --check .
uv run --locked pytest
