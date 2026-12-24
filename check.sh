#!/usr/bin/env bash
# The gate: every mechanical check, cheapest first. It stops at the first
# failure and names the step. AGENTS.md says what this cannot judge.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

syntax() {
  local script
  for script in parley setup.sh test.sh check.sh todo-check.sh; do bash -n "$script" || return 1; done
  for script in ui/*.js ui/*.mjs ui/*.cjs; do node --check "$script" || return 1; done
}

queue() {
  ./todo-check.sh --self-test && ./todo-check.sh
}

step() {
  local name="$1"
  shift
  echo "==> $name"
  if ! "$@"; then
    echo "check: '$name' failed" >&2
    exit 1
  fi
}

skipped=()
step syntax syntax
step queue queue
step cli ./test.sh
command -v expect >/dev/null || skipped+=('terminal prompts in the cli step: install expect')
step ui node --test ui/*.test.mjs
if [[ "${PARLEY_BROWSER:-0}" == 1 ]]; then
  step browser node ui/browser.cjs
else
  skipped+=('browser: run PARLEY_BROWSER=1 ./check.sh with Playwright available')
fi

echo 'check: all steps passed'
# An empty array is unbound under set -u in Bash 3.2.
for note in ${skipped[@]+"${skipped[@]}"}; do echo "check: skipped $note"; done
