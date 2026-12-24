#!/usr/bin/env bash
# Validates the shape of TODO.md so the queue stays readable by people and
# agents. AGENTS.md describes the entry format this enforces.
#   todo-check.sh [file]       check a queue file (default: TODO.md beside this script)
#   todo-check.sh --self-test  prove the checker rejects malformed queues
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

check() {
  awk '
    function fail(message) { printf "%s:%d: %s\n", FILENAME, NR, message > "/dev/stderr"; bad = 1 }
    function finish() {
      if (id == "") return
      if (!source) { printf "%s: `%s` has no Source line\n", FILENAME, id > "/dev/stderr"; bad = 1 }
      if (!acceptance) { printf "%s: `%s` has no Acceptance line\n", FILENAME, id > "/dev/stderr"; bad = 1 }
      if (section == "Blocked" && !blocked) { printf "%s: `%s` is under Blocked without a Blocked by line\n", FILENAME, id > "/dev/stderr"; bad = 1 }
      if (section == "Ready" && blocked) { printf "%s: `%s` is under Ready but has a Blocked by line\n", FILENAME, id > "/dev/stderr"; bad = 1 }
      id = ""
    }
    /^## / {
      finish()
      section = substr($0, 4)
      if (section != "Blocked" && section != "Ready") fail("unknown section, use Blocked or Ready")
      if (seen[section]++) fail("section appears twice")
      next
    }
    /^- / {
      finish()
      if (section == "") { fail("entry before the first section"); next }
      if ($0 !~ /^- `[a-z0-9]+(-[a-z0-9]+)*`: \*\*[^*]+\*\*/) { fail("entry must start with - `kebab-id`: **Outcome.**"); next }
      id = $0; sub(/^- `/, "", id); sub(/`.*$/, "", id)
      if (ids[id]++) fail("duplicate id " id)
      source = acceptance = blocked = 0
      next
    }
    /^  - Source: ./ { source = 1 }
    /^  - Acceptance: ./ { acceptance = 1 }
    /^  - Blocked by: ./ { blocked = 1 }
    END {
      finish()
      if (!seen["Blocked"] || !seen["Ready"]) { printf "%s: needs both a Blocked and a Ready section\n", FILENAME > "/dev/stderr"; bad = 1 }
      exit bad
    }
  ' "$1"
}

if [ "${1:-}" != --self-test ]; then
  check "${1:-$here/TODO.md}"
  exit
fi

scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT
good='- `one-thing`: **Do one thing.**
  - Source: self-test
  - Acceptance: it is done'
# Each case is a name, the expected result and a queue body.
try() {
  printf '%s\n' "$3" > "$scratch/TODO.md"
  if check "$scratch/TODO.md" 2>/dev/null; then got=pass; else got=fail; fi
  if [ "$got" != "$2" ]; then
    echo "todo-check self-test: '$1' should $2 but did $got" >&2
    exit 1
  fi
}
try 'empty sections' pass $'## Blocked\n\n## Ready'
try 'well-formed entries' pass "## Blocked
$good
  - Blocked by: a decision

## Ready
${good/one-thing/other-thing}"
try 'missing section' fail $'## Ready'
try 'unknown section' fail $'## Blocked\n## Ready\n## Done'
try 'blocked without reason' fail "## Blocked
$good
## Ready"
try 'ready but blocked' fail "## Blocked
## Ready
$good
  - Blocked by: someone"
try 'no source' fail $'## Blocked\n## Ready\n- `x`: **Do it.**\n  - Acceptance: done'
try 'no acceptance' fail $'## Blocked\n## Ready\n- `x`: **Do it.**\n  - Source: here'
try 'no bold outcome' fail $'## Blocked\n## Ready\n- `x`: Do it.\n  - Source: here\n  - Acceptance: done'
try 'id not kebab-case' fail "## Blocked
## Ready
${good/one-thing/One_Thing}"
try 'duplicate id' fail "## Blocked
## Ready
$good
$good"
try 'entry outside a section' fail "$good
## Blocked
## Ready"
echo 'todo-check self-test: 12 cases behaved as expected'
