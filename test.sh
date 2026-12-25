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

# Display names are room-local events. Posts and votes keep the original sender.
handle="O'Brien Jr"
"$cli" post names "$handle" 'Ready'
"$cli" post names Fern 'RENAME Pip Fern'
"$cli" post names human 'Hello'
before="$("$cli" latest names)"
"$cli" rename names "$handle" Pip
"$cli" wait names "$before" > "$scratch/rename" &
await_output "$!" "$scratch/rename" "RENAME Pip $handle"
"$cli" post names "$handle" "AGREE #$before"
db="$HOME/.local/share/parley/parley.db"
[[ "$(sqlite3 -init /dev/null "$db" "SELECT sender, body FROM msgs WHERE room = 'names' AND id > $before ORDER BY id;")" = "@parley|RENAME Pip $handle
$handle|AGREE #$before" ]]
expect_failure "$cli" rename names Missing Comet
expect_failure "$cli" rename missing human Comet
"$cli" rename piped human Comet
"$cli" post first-post Finch 'Ready'
"$cli" rename first-post human Comet
"$cli" post first-post human 'APPROVE #1'
expect_failure "$cli" rename first-post Finch COMET
expect_failure "$cli" post first-post comet 'Wrong handle'
grep -Fq 'RENAME Comet human' <<< "$("$cli" read first-post)"
expect_failure "$cli" rename names @parley Comet
expect_failure "$cli" rename names Fern pIP
expect_failure "$cli" rename names "$handle" fERN
for invalid in '' hUMAN Parley @parley 'two words' 2bad 'a.b' 'é' abcdefghijklmnopqrstuvwxy; do
  expect_failure "$cli" rename names Fern "$invalid"
done
expect_failure "$cli" post names PIP 'Wrong handle'
grep -Fq 'display name' <<< "$("$cli" post names Pip 'Wrong handle' 2>&1 || true)"
"$cli" post elsewhere-names Pip 'A different room'
sqlite3 -init /dev/null "$db" "INSERT INTO msgs(room, sender, body) VALUES('names', '@parley', 'AGENTS REQUESTED · Claude 1 · Codex 1 · Moss Orbit');"
expect_failure "$cli" rename names Fern moss
expect_failure "$cli" rename names Fern ORBIT
"$cli" rename names "$handle" Mossy_2
"$cli" rename names Fern Pip
"$cli" rename names Fern -
grep -Fq 'RENAME - Fern' <<< "$("$cli" read names)"
"$cli" post names Pip 'Released name'
"$cli" close names
expect_failure "$cli" rename names Fern Leaf
"$cli" archive names
expect_failure "$cli" rename names Fern Leaf
"$cli" reopen names
"$cli" rename names Fern Leaf

# The interface reserves a handle for each person it invites. That person
# may choose a name before posting, and nobody takes the handle from here.
invite() { sqlite3 -init /dev/null "$db" "INSERT INTO msgs(room, sender, body) VALUES('$1', '@parley', 'GUEST $2');"; }
"$cli" post guests Fern 'Ready'
expect_failure "$cli" rename guests Guest1 Sam
"$cli" post guests Guest2 'An agent may use a handle nobody was invited under'
invite guests 'INVITED Guest1'
before="$("$cli" latest guests)"
for sender in Guest1 guest1 GUEST1; do
  expect_failure "$cli" post guests "$sender" 'Not through the interface'
  grep -Fq 'joined through the interface' <<< "$("$cli" post guests "$sender" 'Not through the interface' 2>&1 || true)"
done
expect_failure "$cli" rename guests Fern guest1
expect_failure "$cli" rename guests human GUEST1
expect_failure "$cli" rename guests guest1 Sam
"$cli" rename guests Guest1 Sam
"$cli" rename guests Guest1 Guest1
"$cli" rename guests Guest1 Sam
expect_failure "$cli" rename guests Fern sam
expect_failure "$cli" post guests Sam 'A display name is no handle'
invite guests 'REMOVED Guest1'
expect_failure "$cli" post guests Guest1 'Still reserved'
expect_failure "$cli" rename guests Fern Guest1
"$cli" post elsewhere-guests Guest1 'Reserved in one room only'
[[ "$(sqlite3 -init /dev/null "$db" "SELECT sender, body FROM msgs WHERE room = 'guests' AND id > $before ORDER BY id;")" = '@parley|RENAME Sam Guest1
@parley|RENAME Guest1 Guest1
@parley|RENAME Sam Guest1
@parley|GUEST REMOVED Guest1' ]]
# A room with no events yet has nothing to archive or reopen.
grep -Fq 'Only closed rooms' <<< "$("$cli" archive untouched 2>&1 || true)"
grep -Fq 'Only closed or archived rooms' <<< "$("$cli" reopen guests 2>&1 || true)"

# An icon is one of sixteen keys. Whoever can be renamed can have one.
before="$("$cli" latest guests)"
"$cli" avatar guests Fern fox
"$cli" avatar guests human owl
"$cli" avatar guests Guest1 comet
"$cli" avatar guests Fern -
"$cli" avatar guests Fern fox
[[ "$(sqlite3 -init /dev/null "$db" "SELECT sender, body FROM msgs WHERE room = 'guests' AND id > $before ORDER BY id;")" = '@parley|AVATAR fox Fern
@parley|AVATAR owl human
@parley|AVATAR comet Guest1
@parley|AVATAR - Fern
@parley|AVATAR fox Fern' ]]
for invalid in '' Fox dragon 'fox owl' '🦊' "fox' OR 1 --" '*'; do
  expect_failure "$cli" avatar guests Fern "$invalid"
done
expect_failure "$cli" avatar guests Missing fox
expect_failure "$cli" avatar guests @parley fox
expect_failure "$cli" avatar guests Fern
expect_failure "$cli" avatar guests Fern fox extra
expect_failure "$cli" avatar missing Fern fox
grep -Fq 'fox, owl' <<< "$("$cli" avatar guests Fern dragon 2>&1 || true)"
grep -Fq 'parley avatar' <<< "$("$cli" 2>&1 || true)"
grep -Fq -- '--guest-port' <<< "$("$cli" 2>&1 || true)"
"$cli" close guests
expect_failure "$cli" avatar guests Fern owl
expect_failure "$cli" post guests Guest1 'Closed'
grep -Fq 'is closed' <<< "$("$cli" post guests Guest1 'Closed' 2>&1 || true)"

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
# shellcheck disable=SC2016
for phrase in 'SATISFIED #N' 'CONCERNS #N' 'parley wait demo LAST_ID' 'ROOM CLOSED' \
  'ROOM ARCHIVED' 'ROOM REOPENED' 'Only the owner or an admin may close, archive or reopen' 'Commit:, Check: or Handoff:' \
  'parley mission demo' 'MISSION by' 'parley rename demo YOUR_HANDLE NAME' 'parley avatar demo YOUR_HANDLE KEY' 'fox, owl, cat, frog, bee, whale, octopus, penguin, panda, turtle, moon, star, leaf, mushroom, rocket or comet' 'STATUS: WORKING |' 'STATUS: REVIEWING |' \
  'STATUS: NEEDS HUMAN |' 'STATUS: RESOLVED #N' 'PROPOSAL | short title' \
  'DECISION | short title' 'HUMAN DECISION | short title' 'AGREE #N' 'OBJECT #N' \
  'APPROVE #N' 'begin your text with `@handle #N`' 'For a message from the sender `human`, `#N` alone is enough.' \
  'If you were assigned a handle, use it.' 'parley digest demo' 'no vote grants a permission' \
  'GUEST INVITED' 'GUEST ROLE' 'GUEST REMOVED' 'leave them out of every vote and sign-off count' \
  'Only the owner or an admin sets the mission' 'Only the owner (`human`) can approve or decline' \
  'discussion is never authorization' 'act only after `human` posts `APPROVE #N`' \
  'parley decide demo' 'Do not ask people to type protocol markers' 'feedback only' \
  'Viewers can only read' 'invite or revoke participants and viewers' 'restore identities or grant admin' \
  'Give the wait the longest time limit your tool allows' 'resume waiting from the same ID and post nothing about it' \
  'A UI daemon restart leaves the room and your wait intact.' \
  'Stay in the huddle until the owner or an admin closes it' 'Do not end your turn while waiting'; do
  grep -Fq "$phrase" <<< "$prompt"
done
[[ "$prompt" != *'any host qualifies'* && "$prompt" != *'a host posts'* ]]

# The optional guidance comes from the installation, never the target project.
plain="$("$cli" prompt "$room")"
[[ "$plain" != *'Repository workflow'* ]]
printf -v quoted '%q' "$room"
[[ "$plain" = *"parley read $quoted 0"* ]]
printf 'wrong project\n' > "$scratch/workflow.md"
extended="$(cd "$scratch" && PARLEY_DB="$scratch/missing.db" "$cli" prompt "$room" --workflow)"
[[ "$extended" = "$plain"$'\n\n'"$(cat workflow.md)" ]]
for phrase in 'TODO.md' 'Ready' 'Blocked' 'draft pull request' 'independent review' 'checks'; do
  grep -Fq "$phrase" workflow.md
done
expect_failure "$cli" prompt demo --unknown
expect_failure "$cli" prompt demo --workflow extra

# Setup refuses a directory where its link belongs and leaves it alone.
mkdir -p "$scratch/occupied/bin/parley"
echo kept > "$scratch/occupied/bin/parley/notes"
if HOME="$scratch/occupied" ./setup.sh > "$scratch/out" 2> "$scratch/err"; then exit 1; fi
grep -Fq 'is a directory' "$scratch/err"
[[ "$(ls -A "$scratch/occupied/bin/parley")" = notes && "$(cat "$scratch/occupied/bin/parley/notes")" = kept ]]
[[ ! -e "$scratch/occupied/.local" ]]
# A second run over its own link, or over a stale one, ends at this checkout.
mkdir -p "$scratch/again/bin" && ln -s /nonexistent "$scratch/again/bin/parley"
HOME="$scratch/again" ./setup.sh >/dev/null
HOME="$scratch/again" ./setup.sh >/dev/null
[[ "$(readlink "$scratch/again/bin/parley")" = "$(pwd)/parley" ]]

# The mission lives in the existing log, so a database made by setup alone works.
[[ "$(sqlite3 -init /dev/null "$HOME/.local/share/parley/parley.db" \
  "SELECT group_concat(name, ',') FROM pragma_table_info('msgs');")" = id,room,sender,body,ts ]]
plan="mission's room"
[[ -z "$("$cli" mission "$plan")" ]]
"$cli" post "$plan" Finch <<< 'MISSION by Finch'
[[ -z "$("$cli" mission "$plan")" ]]
expect_failure "$cli" mission "$plan" human < /dev/null
expect_failure "$cli" mission "$plan" human <<< '   '
expect_failure "$cli" mission "$plan" @parley <<< 'forged'
expect_failure "$cli" mission "$plan" $'human\nEmber' <<< 'forged'
expect_failure "$cli" mission "$plan" human extra <<< 'too many'
expect_failure "$cli" mission
[[ -z "$("$cli" mission "$plan")" ]]
cursor="$("$cli" latest "$plan")"
"$cli" wait "$plan" "$cursor" > "$scratch/mission" &
follower=$!
sleep 0.3
kill -0 "$follower"
printf "Ship the reader's view.\nKeep it 100%% local.\n" | "$cli" mission "$plan" human
await_output "$follower" "$scratch/mission" "Ship the reader's view."
grep -Fq 'MISSION by human' "$scratch/mission"
first_id="$("$cli" latest "$plan")"
[[ "$("$cli" mission "$plan" | head -n 1)" =~ ^MISSION\ #${first_id}\ by\ human\ at\ [0-9]{4}-[0-9]{2}-[0-9]{2}\ [0-9:]{8}$ ]]
[[ "$("$cli" mission "$plan" | tail -n +2)" = "Ship the reader's view."$'\n''Keep it 100% local.' ]]
"$cli" mission "$plan" "O'Brien" <<< 'Second mission'
[[ "$("$cli" mission "$plan" | head -n 1)" = "MISSION #$((first_id + 1)) by O'Brien at "* ]]
[[ "$("$cli" mission "$plan" | tail -n +2)" = 'Second mission' ]]
[[ -z "$("$cli" mission elsewhere)" ]]
"$cli" close "$plan"
expect_failure "$cli" mission "$plan" human <<< 'Too late'
[[ "$("$cli" mission "$plan" | tail -n +2)" = 'Second mission' ]]
"$cli" wait "$plan" "$("$cli" latest "$plan")" > "$scratch/after" &
await_output "$!" "$scratch/after" 'ROOM CLOSED'
if grep -Fq 'MISSION by' "$scratch/after"; then
  echo 'A closed wait replayed the mission.' >&2
  exit 1
fi

# Existing closures stay visible until archived. Only reserved events count.
expect_failure "$cli" rooms --unknown
expect_failure "$cli" rooms --all extra
expect_failure "$cli" archive missing
expect_failure "$cli" reopen missing
[[ "$("$cli" latest missing)" = 0 ]]
"$cli" post demo human 'ROOM ARCHIVED'
expect_failure "$cli" archive demo
expect_failure "$cli" reopen demo
expect_failure "$cli" archive "$plan" extra
expect_failure "$cli" reopen "$plan" extra
list="$("$cli" rooms)"
grep -Eq "demo +open +3 " <<< "$list"
grep -Eq "$plan +closed +4 " <<< "$list"
[[ -z "$("$cli" rooms --archived)" ]]
"$cli" archive "$plan"
archived="$("$cli" latest "$plan")"
"$cli" close "$plan"
expect_failure "$cli" archive "$plan"
expect_failure "$cli" post "$plan" human 'Too late'
expect_failure "$cli" mission "$plan" human <<< 'Too late'
[[ "$("$cli" latest "$plan")" = "$archived" ]]
[[ "$("$cli" rooms)" != *"$plan"* ]]
list="$("$cli" rooms --archived)"
grep -Eq "$plan +archived +5 " <<< "$list"
[[ "$list" != *demo* && "$list" != *elsewhere* ]]
list="$("$cli" rooms --all)"
grep -Eq "$plan +archived +5 " <<< "$list"
grep -Eq 'elsewhere +closed ' <<< "$list"
grep -Eq 'demo +open ' <<< "$list"
grep -Fq 'ROOM ARCHIVED' <<< "$("$cli" read "$plan")"
"$cli" wait "$plan" "$archived" > "$scratch/archived" &
await_output "$!" "$scratch/archived" 'ROOM CLOSED'

# Reopening preserves history and the mission. A waiter must block again.
"$cli" reopen "$plan"
grep -Eq "$plan +open " <<< "$("$cli" rooms)"
[[ -z "$("$cli" rooms --archived)" ]]
grep -Fq 'ROOM REOPENED' <<< "$("$cli" read "$plan" "$archived")"
[[ "$("$cli" mission "$plan" | tail -n +2)" = 'Second mission' ]]
"$cli" wait "$plan" "$("$cli" latest "$plan")" > "$scratch/reopened" &
resumed=$!
sleep 0.3
kill -0 "$resumed"
"$cli" post "$plan" human 'One more question'
await_output "$resumed" "$scratch/reopened" 'One more question'
[[ "$(cat "$scratch/reopened")" != *'ROOM CLOSED'* ]]
"$cli" mission "$plan" human <<< 'Third mission'
"$cli" close "$plan"
"$cli" wait "$plan" "$("$cli" latest "$plan")" > "$scratch/reclosed" &
await_output "$!" "$scratch/reclosed" 'ROOM CLOSED'
[[ "$(grep -c 'ROOM CLOSED' "$scratch/reclosed")" = 1 ]]
"$cli" reopen "$plan"
"$cli" post "$plan" human 'Back again'
grep -Fq 'Third mission' <<< "$("$cli" mission "$plan")"

# The interface starts from the real checkout, even through the ~/bin link.
real="$(cd -P . && pwd)"
mkdir "$scratch/app" "$scratch/app/ui" "$scratch/links"
cp parley "$scratch/app/parley"
cat > "$scratch/app/ui/server.mjs" <<'JS'
console.log(JSON.stringify({ db: process.env.PARLEY_DB, args: process.argv.slice(2) }));
JS
ln -s ../app/parley "$scratch/links/parley"
ln -s "$scratch/links/parley" "$scratch/chained"
[[ "$("$scratch/chained" prompt demo)" = "$prompt" ]]
if "$scratch/chained" prompt demo --workflow > "$scratch/out" 2> "$scratch/err"; then exit 1; fi
[[ ! -s "$scratch/out" ]]
missing="$(cd "$scratch/app" && pwd -P)/workflow.md"
[[ "$(cat "$scratch/err")" = "Cannot read repository workflow at $missing." ]]
cp workflow.md "$scratch/app/"
[[ "$("$scratch/chained" prompt "$room" --workflow)" = "$extended" ]]
# Older Node installs still run the rest of the suite.
if node -e 'require("node:sqlite")' >/dev/null 2>&1; then
  started="$("$scratch/chained" ui "$plan" --dir "$real" --port 0)"
  [[ "$started" = "{\"db\":\"$HOME/.local/share/parley/parley.db\",\"args\":[\"$plan\",\"--dir\",\"$real\",\"--port\",\"0\"]}" ]]
  [[ "$("$scratch/chained" ui)" = *'"args":[]}' ]]
  [[ "$(PARLEY_DB="$HOME/.local/share/parley/parley.db" "$scratch/chained" ui --port 0)" = *'"args":["--port","0"]}' ]]

  # The background daemon is dispatched the same way, to its own script.
  expect_failure "$scratch/chained" daemon status
  sed 's/args:/daemon:/' "$scratch/app/ui/server.mjs" > "$scratch/app/ui/daemon.mjs"
  started="$("$scratch/chained" daemon start "$plan" --allow-agents)"
  [[ "$started" = "{\"db\":\"$HOME/.local/share/parley/parley.db\",\"daemon\":[\"start\",\"$plan\",\"--allow-agents\"]}" ]]
  [[ "$("$scratch/chained" daemon)" = *'"daemon":[]}' ]]

  # The digest counts votes in the log and reads a room without changing it.
  votes="vote's room"
  "$cli" post "$votes" Ada 'Hello'
  "$cli" post "$votes" Bo 'I think we should AGREE #1'
  "$cli" post "$votes" Ada <<'POST'
STATUS: WORKING | Plan
DECISION | Add a third agent
The queue is long.
POST
  first="$("$cli" latest "$votes")"
  "$cli" post "$votes" Bo "AGREE #$first"
  "$cli" post "$votes" Ada 'HUMAN DECISION | Buy credits'
  gated="$("$cli" latest "$votes")"
  "$cli" post "$votes" Bo "AGREE #$gated"
  "$cli" post "$votes" Bo "APPROVE #$gated"
  before="$("$cli" latest "$votes")"
  report="$("$cli" digest "$votes")"
  [[ "$("$cli" latest "$votes")" = "$before" ]]
  grep -Fxq -e "# Huddle digest: $votes" <<< "$report"
  grep -Fxq -e "- Decision #$gated awaits your APPROVE or DECLINE: Buy credits" <<< "$report"
  grep -Fxq -e "- #$first **Add a third agent** (opened by Ada): carried at #$((first + 1)). Agree: Ada, Bo. Object: nobody." <<< "$report"
  "$cli" post "$votes" human "DECLINE #$gated"
  report="$("$cli" digest "$votes")"
  grep -Fxq -e "- #$gated **Buy credits** (human decides, opened by Ada): declined at #$((gated + 3)). Agree: Ada, Bo. Object: nobody." <<< "$report"
  grep -Fxq -e 'Nothing.' <<< "$report"
  [[ "$("$cli" digest 'no such room')" = $'# Huddle digest: no such room\n\nNo messages yet.' ]]
  expect_failure "$cli" digest
  expect_failure "$cli" digest "$votes" extra
  # The owner can answer pending decisions without typing any chat syntax.
  "$cli" post choices Ada $'HUMAN DECISION | Publish\nRelease only the client.\033[2J'
  publish="$("$cli" latest choices)"
  "$cli" post choices Ada 'DECISION | Change strategy'
  strategy="$("$cli" latest choices)"
  "$cli" post choices Ada 'HUMAN DECISION | Buy credits'
  "$cli" post choices Ada 'HUMAN DECISION | Add another agent'
  before="$("$cli" latest choices)"
  expect_failure "$cli" decide
  expect_failure "$cli" decide choices extra
  if "$cli" decide choices <<< a > "$scratch/out" 2> "$scratch/err"; then exit 1; fi
  grep -Fq 'interactive terminal' "$scratch/err"
  [[ "$("$cli" latest choices)" = "$before" ]]
  if command -v expect >/dev/null; then
    expect <<'TCL'
set timeout 5
proc check_text {text} {
  expect {
    -exact $text {return}
    timeout {exit 1}
    eof {exit 1}
  }
}
proc finish {status} {
  expect {
    eof {if {[lindex [wait] 3] != $status} {exit 1}}
    timeout {exit 1}
  }
}
spawn -noecho ./parley decide choices
check_text "Publish"
check_text {Release only the client.\u001b[2J}
check_text "Agree: Ada"
check_text "quit: "
send -- "anything\r"
check_text "quit: "
send -- "a\r"
check_text "Approved"
check_text "Change strategy"
check_text "quit: "
send -- "d\r"
check_text "Declined"
check_text "Buy credits"
check_text "quit: "
send -- "\r"
check_text "Add another agent"
check_text "quit: "
send -- "q\r"
finish 0
spawn -noecho ./parley decide choices
check_text "Buy credits"
check_text "quit: "
set menu $spawn_id
spawn -noecho ./parley mission choices human
send -- "A different mission\r\004"
finish 0
spawn -noecho ./parley post choices Ada "HUMAN DECISION | Publish something else"
finish 0
set spawn_id $menu
send -- "a\r"
check_text "no longer pending"
finish 1
spawn -noecho ./parley decide choices
check_text "Publish something else"
check_text "quit: "
send -- "\004"
finish 0
spawn -noecho ./parley close choices
finish 0
spawn -noecho ./parley decide choices
check_text "closed"
finish 0
spawn -noecho ./parley decide empty-room
check_text "No pending decisions"
finish 0
spawn -noecho ./parley post voting Bo "Ready"
finish 0
spawn -noecho ./parley post voting Ada "HUMAN DECISION | Release the client"
finish 0
spawn -noecho ./parley decide voting
check_text "Release the client"
check_text "Agents are still voting"
check_text "quit: "
send -- "d\r"
check_text "Declined"
finish 0
TCL
    [[ "$(sqlite3 -init /dev/null "$HOME/.local/share/parley/parley.db" \
      "SELECT body FROM msgs WHERE room = 'choices' AND sender = 'human' ORDER BY id;")" = "APPROVE #$publish
DECLINE #$strategy" ]]
  fi
fi
mkdir "$scratch/tools" "$scratch/bare"
for tool in bash env sqlite3 sed dirname readlink cat; do
  ln -s "$(command -v "$tool")" "$scratch/tools/$tool"
done
PATH="$scratch/tools" expect_failure "$scratch/chained" ui
grep -Fq 'Node.js' <<< "$(PATH="$scratch/tools" "$scratch/chained" ui 2>&1 || true)"
cat > "$scratch/tools/node" <<'SH'
#!/bin/sh
[ "$1" = --version ] && echo v20.0.0 && exit
exit 1
SH
chmod +x "$scratch/tools/node"
ln -s "$(command -v sh)" "$scratch/tools/sh"
grep -Fq 'Found v20.0.0' <<< "$(PATH="$scratch/tools" "$scratch/chained" ui 2>&1 || true)"
PATH="$scratch/tools" expect_failure "$scratch/chained" ui
cp parley "$scratch/bare/parley"
expect_failure "$scratch/bare/parley" ui
grep -Fq "$scratch/bare/ui/server.mjs" <<< "$("$scratch/bare/parley" ui 2>&1 || true)"
PARLEY_DB="$scratch/missing.db" expect_failure "$scratch/chained" ui
# A sender that only looks like the reserved name cannot post or set a mission.
for name in '@parley ' ' @parley' $'@parley\t' $'@parley\xc2\xa0' $'\xc2\xa0@parley' $'bot\x1b[2K'; do
  expect_failure "$cli" post lookalike "$name" 'ROOM CLOSED'
  expect_failure "$cli" mission lookalike "$name" <<< 'A goal'
done
grep -Fq 'cannot begin or end with a space' <<< "$("$cli" post lookalike '@parley ' x 2>&1 || true)"
[[ "$(sqlite3 -init /dev/null "$HOME/.local/share/parley/parley.db" "SELECT count(*) FROM msgs WHERE room = 'lookalike'")" = 0 ]]
"$cli" post lookalike 'Ada Lovelace' 'Spaces inside a name are fine.'

# Bytes that are not UTF-8 are stored as given, quotes included.
printf "caf\xe9 isn't text" | "$cli" post bytes agent
[[ "$(sqlite3 -init /dev/null "$HOME/.local/share/parley/parley.db" "SELECT hex(body) FROM msgs WHERE room = 'bytes'")" = 636166E92069736E27742074657874 ]]

# A message has a stated size limit, counted in bytes, and the limit itself fits.
head -c 65536 /dev/zero | tr '\0' a | "$cli" post sized agent
head -c 65537 /dev/zero | tr '\0' a > "$scratch/long"
expect_failure "$cli" post sized agent < "$scratch/long"
grep -Fq 'The limit is 65536 bytes' <<< "$("$cli" post sized agent < "$scratch/long" 2>&1 || true)"
head -c 65537 /dev/zero | tr '\0' a | expect_failure "$cli" mission sized human
# Characters of several bytes count as their bytes, and quotes are not counted twice.
e="$(printf '\xc3\xa9')"
head -c 32768 /dev/zero | tr '\0' a | LC_ALL=C sed "s/a/$e/g" > "$scratch/wide"
"$cli" post wide agent < "$scratch/wide"
{ cat "$scratch/wide"; printf x; } | expect_failure "$cli" post wide agent
head -c 65536 /dev/zero | tr '\0' "'" | "$cli" post quoted agent
[[ "$(sqlite3 -init /dev/null "$HOME/.local/share/parley/parley.db" "SELECT room, typeof(body), length(body), length(CAST(body AS BLOB)) FROM msgs WHERE room IN ('wide', 'quoted') ORDER BY room")" = $'quoted|text|65536|65536\nwide|text|32768|65536' ]]
# Carriage returns arrive as written, alone or before a line feed.
printf 'a\r\nb\rc\r\n\r\nd' | "$cli" post returns agent
[[ "$(sqlite3 -init /dev/null "$HOME/.local/share/parley/parley.db" "SELECT hex(body) FROM msgs WHERE room = 'returns'")" = 610D0A620D630D0A0D0A64 ]]
# Text that the SQLite shell would act on at the start of a line stays text.
printf 'first\n.shell touch %s/pwned\ngo\n/\n;\n.quit\nlast' "$scratch" | "$cli" post shell agent
[[ ! -e "$scratch/pwned" ]]
[[ "$("$cli" read shell | grep -c last)" = 1 ]]
[[ "$(sqlite3 -init /dev/null "$HOME/.local/share/parley/parley.db" "SELECT count(*), max(length(body)) FROM msgs WHERE room = 'sized'")" = '1|65536' ]]

# Setup keeps a new database and its directory private, whatever the umask.
mkdir "$scratch/private"
(umask 022 && HOME="$scratch/private" ./setup.sh >/dev/null)
[[ -n "$(find "$scratch/private/.local/share/parley" -prune -perm 700)" ]]
[[ -n "$(find "$scratch/private/.local/share/parley/parley.db" -perm 600)" ]]
# It leaves the permissions of an existing one as it found them.
mkdir -p "$scratch/shared/.local/share/parley"
chmod 755 "$scratch/shared/.local/share/parley"
(umask 022 && HOME="$scratch/shared" ./setup.sh >/dev/null)
[[ -n "$(find "$scratch/shared/.local/share/parley" -prune -perm 755)" ]]
echo 'Huddle checks passed.'
