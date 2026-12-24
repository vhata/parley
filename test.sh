#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"
scratch="$(mktemp -d)"
cleanup() {
  for pid in $(jobs -pr); do kill "$pid" 2>/dev/null || true; done
  rm -rf "$scratch"
}
trap cleanup EXIT
export HOME="$scratch"
unset PARLEY_DB
./setup.sh >/dev/null
printf '.headers on\n.mode json\n' > "$HOME/.sqliterc"
cli="$HOME/bin/parley"
room="everyone's huddle"

expect_failure() {
  if "$@" >/dev/null 2>&1; then
    echo "Unexpected success: $*" >&2
    exit 1
  fi
}

await_output() {
  local pid="$1" file="$2" expected="$3"
  for ((i=0; i<80; i++)); do
    if ! kill -0 "$pid" 2>/dev/null; then
      wait "$pid"
      grep -Fq "$expected" "$file"
      return
    fi
    sleep 0.1
  done
  echo "Timed out waiting for $expected" >&2
  exit 1
}

# A late human follow-up must reach both agents, even in an older room.
"$cli" post "$room" Finch <<< 'STATUS: NEEDS HUMAN'
"$cli" post "$room" Ember <<< 'STATUS: RESOLVED'
"$cli" post "$room" human <<< 'ROOM CLOSED'
expect_failure "$cli" post "$room" @parley <<< 'ROOM CLOSED'
expect_failure "$cli" post "$room" $'@parley\n' <<< 'ROOM CLOSED'
expect_failure "$cli" close "$room"$'\n'
expect_failure "$cli" close "$room" extra
expect_failure "$cli" read "$room" '0 OR 1'
expect_failure "$cli" wait "$room" -1
cursor="$("$cli" latest "$room")"
[[ -z "$("$cli" read "$room" "$cursor")" ]]
"$cli" close elsewhere
"$cli" wait "$room" "$cursor" > "$scratch/first" &
first=$!
"$cli" wait "$room" "$cursor" > "$scratch/second" &
second=$!
sleep 0.3
kill -0 "$first" "$second"
"$cli" post "$room" human <<< 'Do you both agree?'
await_output "$first" "$scratch/first" 'Do you both agree?'
await_output "$second" "$scratch/second" 'Do you both agree?'
cmp "$scratch/first" "$scratch/second"

"$cli" post "$room" Finch <<< 'CONCERNS #2'
cursor="$("$cli" latest "$room")"
"$cli" wait "$room" "$cursor" > "$scratch/closing" &
listener=$!
sleep 0.3
"$cli" close "$room"
await_output "$listener" "$scratch/closing" 'ROOM CLOSED'
"$cli" close "$room"
expect_failure "$cli" post "$room" Ember <<< 'late post'
[[ "$("$cli" read "$room" "$cursor" | grep -c '@parley')" = 1 ]]
"$cli" wait "$room" "$("$cli" latest "$room")" > "$scratch/closed" &
await_output "$!" "$scratch/closed" 'ROOM CLOSED'
history="$("$cli" read "$room")"
grep -Fq 'Do you both agree?' <<< "$history"
prompt="$("$cli" prompt demo)"
for phrase in 'SATISFIED #N' 'CONCERNS #N' 'parley wait demo LAST_ID' 'ROOM CLOSED'; do
  grep -Fq "$phrase" <<< "$prompt"
done
echo 'Huddle checks passed.'
