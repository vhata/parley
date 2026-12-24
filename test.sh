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

# A quoted message takes precedence over stdin. Redirected input stays quiet.
"$cli" post demo human "It's working!" <<< 'ignored'
grep -Fq "It's working!" <<< "$("$cli" read demo)"
printf 'first line\nsecond line\n' | "$cli" post demo Finch > "$scratch/out" 2> "$scratch/err"
[[ ! -s "$scratch/out" && ! -s "$scratch/err" ]]
grep -Fq 'second line' <<< "$("$cli" read demo)"
expect_failure "$cli" post demo human too many
expect_failure "$cli" post demo human ''
expect_failure "$cli" post demo human < /dev/null
expect_failure "$cli" post demo human <<< '   '
expect_failure "$cli" post demo @parley 'ROOM CLOSED'
printf 'piped body\n' | "$cli" post piped
grep -Fq 'human' <<< "$("$cli" read piped)"

# Exercise the terminal-only prompts when Expect is available.
if command -v expect >/dev/null; then
  expect <<'TCL'
set timeout 3
proc check_text {text} {
  expect {
    -exact $text {return}
    timeout {exit 1}
    eof {exit 1}
  }
}
spawn -noecho ./parley post tty human
check_text "  human"
check_text {Send to tty as human? [y/N] }
send -- "\r"
check_text "Cancelled"
expect eof
spawn -noecho ./parley post tty "It's working!"
check_text "  It's working!"
check_text {Send to tty as human? [y/N] }
send -- "y\r"
check_text "Posted to tty as human."
expect eof
spawn -noecho ./parley post tty
check_text "Ctrl+D to send"
send -- "another message\r\004"
check_text "Posted to tty as human."
expect eof
TCL
  [[ "$(sqlite3 -init /dev/null "$HOME/.local/share/parley/parley.db" \
    "SELECT sender, body FROM msgs WHERE room = 'tty' ORDER BY id;")" = "human|It's working!
human|another message" ]]
fi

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
