#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../portal/frontend"
npm ci
npm run check
if [[ -z ${PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH:-} ]]; then
  npx playwright install --with-deps --only-shell chromium
fi
npm run test:e2e
