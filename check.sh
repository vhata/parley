#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

for script in parley setup.sh test.sh check.sh; do bash -n "$script"; done
for script in ui/*.js ui/*.mjs ui/*.cjs; do node --check "$script"; done
./test.sh
node --test ui/*.test.mjs
if [[ "${PARLEY_BROWSER:-0}" == 1 ]]; then
  node ui/browser.cjs
fi
