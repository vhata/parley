#!/usr/bin/env bash
# Validates the shape of TODO.md so the queue stays readable by people and
# agents. AGENTS.md describes the entry format this enforces.
#   todo-check.sh [file]       check a queue file (default: TODO.md beside this script)
#   todo-check.sh --self-test  prove the checker rejects malformed queues
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

check() {
  # Bytes, so a no-break space is two known characters in any locale.
  LC_ALL=C awk '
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
      entry = 0
      if (section != "Blocked" && section != "Ready") fail("unknown section, use Blocked or Ready")
      if (seen[section]++) fail("section appears twice")
      next
    }
    # A no-break space or a control character is as blank as a space.
    { flat = $0; gsub(/\302\240|[\001-\037\177]/, " ", flat) }
    /^- / {
      finish()
      entry = 1
      if (section == "") { fail("entry before the first section"); next }
      if (flat !~ /^- `[a-z0-9]+(-[a-z0-9]+)*`: \*\*[^*]*[^* ][^*]*\*\*/) { fail("entry must start with - `kebab-id`: **Outcome.**"); next }
      id = $0; sub(/^- `/, "", id); sub(/`.*$/, "", id)
      if (ids[id]++) fail("duplicate id " id)
      source = acceptance = blocked = 0
      next
    }
    section == "" || /^[ \t]*$/ { next }
    # Inside a section every line is an entry or indented under one.
    /^[^ ]/ { finish(); entry = 0; fail("not an entry, start it with - `kebab-id`: **Outcome.**"); next }
    !entry { fail("line belongs to no entry"); next }
    !/^  / { fail("indent lines under an entry with at least two spaces"); next }
    /^[ \t]+[-*+] `[^`]*`:/ { fail("an entry starts at the margin"); next }
    # A reserved field in any other spelling would slip past the rules
    # below: behind another list marker, in a quote or with emphasis.
    { bare = tolower(flat); gsub(/[*_]/, "", bare) }
    bare ~ /^[ >+-]*([0-9]+[.)][ >+-]*)?(source|acceptance|blocked +by) *:/ {
      if ($0 !~ /^  - (Source|Acceptance|Blocked by): / || flat !~ /^  - [A-Za-z ]+: +[^ ]/) { fail("write the field as two spaces, then - Name: value"); next }
    }
    /^  - Source: / { source = 1 }
    /^  - Acceptance: / { acceptance = 1 }
    /^  - Blocked by: / { blocked = 1 }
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
# shellcheck disable=SC2016
good='- `one-thing`: **Do one thing.**
  - Source: self-test
  - Acceptance: it is done'
# Each case is a name, the expected result and a queue body.
cases=0
try() {
  cases=$((cases + 1))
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
try 'blank source' fail $'## Blocked\n## Ready\n- `x`: **Do it.**\n  - Source:   \n  - Acceptance: done'
try 'blank acceptance' fail $'## Blocked\n## Ready\n- `x`: **Do it.**\n  - Source: here\n  - Acceptance:\t'
try 'blank blocker' fail $'## Blocked\n'"$good"$'\n  - Blocked by:  \n## Ready'
try 'blank outcome' fail $'## Blocked\n## Ready\n- `x`: ** **\n  - Source: here\n  - Acceptance: done'
try 'tab as outcome' fail $'## Blocked\n## Ready\n- `x`: **\t**\n  - Source: here\n  - Acceptance: done'
try 'other list marker' fail $'## Blocked\n## Ready\n* malformed item'
try 'prose in a section' fail $'## Blocked\n## Ready\nSome stray text.'
try 'field with no entry' fail $'## Blocked\n## Ready\n  - Source: nowhere'
try 'field after a stray line' fail "## Blocked
## Ready
$good
stray
  - Blocked by: someone"
ready=$'## Blocked\n## Ready\n'"$good"$'\n'
try 'blocker indented four spaces' fail "$ready"$'    - Blocked by: someone'
nbsp=$'\xc2\xa0'
try 'blocker in a numbered list' fail "$ready"$'  1. Blocked by: someone'
try 'blocker in a parenthesised list' fail "$ready"$'  1) Blocked by: someone'
try 'blocker in a quote' fail "$ready"$'  > - Blocked by: someone'
try 'blocker with a bold name' fail "$ready"$'  - **Blocked by**: someone'
try 'blocker with one bold word' fail "$ready"$'  - **Blocked** by: wait'
try 'blocker with its second word bold' fail "$ready"$'  - Blocked **by**: wait'
try 'blocker with emphasis inside a word' fail "$ready"$'  - Bl*ock*ed _b_y: wait'
try 'source with emphasis inside it' fail $'## Blocked\n## Ready\n- `x`: **Do it.**\n  - So**ur**ce: here\n  - Acceptance: done'
try 'blocker with an underlined name' fail "$ready"$'  - _Blocked by:_ someone'
try 'blocker after a no-break space' fail "$ready  -${nbsp}Blocked by: someone"
try 'blocker with a no-break space in its name' fail "$ready  - Blocked${nbsp}by: someone"
try 'source of a no-break space' fail $'## Blocked\n## Ready\n- `x`: **Do it.**\n  - Source: '"$nbsp"$'\n  - Acceptance: done'
try 'source of a form feed' fail $'## Blocked\n## Ready\n- `x`: **Do it.**\n  - Source: \f\n  - Acceptance: done'
try 'acceptance of a carriage return' fail $'## Blocked\n## Ready\n- `x`: **Do it.**\n  - Source: here\n  - Acceptance: \r'
try 'no-break space as outcome' fail $'## Blocked\n## Ready\n- `x`: **'"$nbsp"$'**\n  - Source: here\n  - Acceptance: done'
try 'evidence that mentions a field' pass "$ready"$'  The source: of this was a review.\n  - See the acceptance: tests in test.sh'
try 'blocker with a tab after the colon' fail "$ready"$'  - Blocked by:\tsomeone'
try 'blocker indented with a tab' fail "$ready"$'\t- Blocked by: someone'
try 'blocker in lower case' fail "$ready"$'  - blocked by: someone'
try 'blocker with another marker' fail "$ready"$'  * Blocked by: someone'
try 'blocker with no marker' fail "$ready"$'  Blocked by: someone'
try 'blocker with a space before the colon' fail "$ready"$'  - Blocked by : someone'
try 'blocker with no space after the colon' fail "$ready"$'  - Blocked by:someone'
try 'blocker with two spaces in its name' fail "$ready"$'  - Blocked  by: someone'
try 'blocker with a tab in its name' fail "$ready"$'  - Blocked\tby: someone'
try 'value in another script' pass $'## Blocked\n## Ready\n- `x`: **\xc3\x89t\xc3\xa9.**\n  - Source: \xe6\x9d\xb1\xe4\xba\xac\n  - Acceptance: \xc3\xa9'
try 'source in lower case' fail $'## Blocked\n## Ready\n- `x`: **Do it.**\n  - source: here\n  - Acceptance: done'
try 'indented entry hidden under another' fail "$ready"$'  - `y`: **Another.**\n  - Blocked by: someone'
try 'line indented by one space' fail "$ready"$' stray'
try 'line indented by a tab' fail "$ready"$'\tstray'
try 'field names inside evidence text' pass "$ready"$'  - Notes: the Source: line and Blocked by: lines are described in AGENTS.md'
try 'free-form evidence lines' pass "## Blocked
## Ready
$good
  - Rules: anything goes here
    and continues here"
echo "todo-check self-test: $cases cases behaved as expected"
