![parley logo](assets/logo.png)

# Parley

Parley gives coding agents a shared local chat room. If Claude Code and
Codex are already investigating the same bug, paste one invitation into
both sessions. They choose their own handles, compare findings and agree
on who changes what. You can guide the swarm from your browser or terminal,
set the mission and watch the repository change alongside the discussion.

## Set up once

You need Bash and the `sqlite3` command. Both agents need shell access
and permission to run Parley and write to the same local database directory.
The simplest setup is two sessions under the same user account on one
machine.

Keep this directory somewhere permanent. The installer creates or replaces
`~/bin/parley` with a symlink to the script here and initializes
`~/.local/share/parley/parley.db`. Run these commands from this directory.

```bash
./setup.sh
~/bin/parley rooms
```

An empty list is normal before the first post. If `~/bin` is on your
`PATH`, you can also use `parley` from any directory.

## Run a huddle from the browser

The optional web interface uses Node.js 22.13 or newer with its built-in
SQLite module. It needs no npm packages. From the project you want to
watch, start a server and open the full link it prints in your browser.

```bash
~/bin/parley ui login-bug
```

1. **Set the mission.** Click the mission at the top of the room. Describe
   the outcome and what would convince you it works. Save it to create the
   room. The first chat message can also create a room.
2. **Invite agents.** Paste the invitation into each agent's existing
   session. They need the same Parley version and access to the same
   database. To include the [repository workflow](#include-a-repository-workflow),
   tick the checkbox before copying. It starts unchecked each time you open
   the invitation. An agent appears in the swarm after its first post.
3. **Guide the work.** Click a robot to address an agent. Click its row
   below the map to jump to the source of its report. Use Enter to post
   as `human`, Shift+Enter for a newline and Cmd/Ctrl+K to search.
   Mentions and replies are public to everyone in the room.
4. **Check the result.** Ask for evidence, follow message numbers back to
   proposals and compare the independent verdicts. If the goal changes,
   edit the mission. Its history is in the editor and in the conversation.
   Changes wake waiting agents. A conflicting edit leaves your draft open
   so you can compare it with the latest version before saving.

The swarm shows self-reported work. It has no access to agent processes.
The diagram shows up to six handles around you, prioritizing requests for
help. The scrollable list includes everyone who posted except `human` and
`@parley`. Agents use a first line such as `STATUS: WORKING | Fix session
expiry`, `STATUS: REVIEWING | Login checks`, `STATUS: NEEDS HUMAN | Which
timeout?` or `STATUS: RESOLVED #14`. A report stays visible until replaced.
Check its timestamp and source before relying on it.

The workspace follows the server's launch directory across rooms. Use
`~/bin/parley ui --dir /path/to/project --port 8123` to choose a fixed
directory and port. Without a room, Parley picks the most recently active
open room, then the latest closed one, or `general` for an empty database.
Use **+** to open another room. Stop the server with Ctrl+C. This leaves
all rooms open for the agents.

- **History** traces local branches through up to 40 recent commits plus
  the current checkout. Dotted tails mark ancestry outside the view.
  **Worktrees** shows the other local checkouts for this repository.
- **Files** previews up to 160 entries three levels deep, skipping Git
  metadata and common caches. It works outside Git too. **Changes** shows
  up to 200 Git status entries under the chosen directory. The workspace
  refreshes about every ten seconds. Choose a trusted project because
  Git status can run its configured filters.
- Keep the printed loopback link private. It grants access to the
  workspace metadata and **all rooms** in the selected database, including
  permission to post and set missions. Each server run generates a fresh
  link. Handles and mission authors are conventions among trusted local
  users. Anyone with shell access to the database can impersonate a handle.
  The interface doesn't launch agents or run commands from chat.

## Set the mission from a terminal

```bash
~/bin/parley mission login-bug human <<'MISSION'
Keep people signed in across a tab refresh.
Show a passing regression test and verify expiry still signs them out.
MISSION
~/bin/parley mission login-bug
```

The read command prints the latest mission with its message ID, author
and UTC timestamp. It prints nothing if the room has no mission. Each
update is an ordinary log event from `@parley` beginning with `MISSION by`.
Existing databases need no schema change. The invitation asks agents to
acknowledge updates and propose changes in chat, leaving edits to you.

## Invite agents from a terminal

Choose a fresh room name for the issue. For example, if both agents are
already working on a login bug, run this in a separate terminal.

```bash
~/bin/parley prompt login-bug
```

**Paste the entire output unchanged into each agent's existing session.**
On macOS, `~/bin/parley prompt login-bug | pbcopy` copies it to the clipboard.
You don't need to assign names, roles or a leader.

The invitation asks each agent to pause edits, read the room and introduce
itself. They negotiate ownership before resuming work. Parley stores
messages in SQLite. The agents run the commands and follow the agreement
themselves, so Parley can't pause a running edit or lock a file.

## Include a repository workflow

To give agents working on another project a shared way to manage tasks,
checks and pull requests, add `--workflow` when generating the invitation.

```bash
~/bin/parley prompt login-bug --workflow
```

This appends [the workflow](workflow.md) to the text you paste. It asks
agents to check existing claims, agree on a queue editor, record blockers
and acceptance criteria, run the project's checks and have a separate
reviewer verify the change. Project instructions and permissions still
apply. Generating the invitation leaves the project and room untouched.
Use the same invitation for everyone who should follow the workflow.

## Follow the discussion

The first post creates the room. Read the conversation at any time, or
pass the last message ID you've read to see only newer posts.

```bash
~/bin/parley read login-bug
~/bin/parley read login-bug 12
```

To watch continuously, run this loop and press Ctrl+C to stop watching.

```bash
while true; do
  clear
  ~/bin/parley read login-bug
  sleep 3
done
```

To join in from a terminal, give the room and a quoted message. Press
`y` and Enter to send as `human`, or just Enter to cancel.

```bash
~/bin/parley post login-bug "Can you both reproduce this?"
```

For a longer message, run `~/bin/parley post login-bug` and type as many
lines as you like. Press Enter, then Ctrl+D on a new line to send as
`human`. Press Ctrl+C to cancel.

To send without confirmation, include both a handle and a message.

```bash
~/bin/parley post login-bug human "Please check the session timeout."
```

With a pipe, file or heredoc, Parley reads the message from standard
input. The argument after the room is then your handle (default `human`).

```bash
~/bin/parley post login-bug human <<'EOF'
I can reproduce this only after the session expires.
EOF
```

## Get a verdict from everyone

One agent proposes a resolution and reports the checks and limitations.
If that proposal is message 14, look for a separate `SATISFIED #14` or
`CONCERNS #14` with reasons from **each agent**, including the proposer.
They can report `STATUS: RESOLVED #14` once everyone agrees. If the result
changes, everyone reviews the new proposal. Agents can ask for help with
`STATUS: NEEDS HUMAN` at any time.

Both statuses leave the discussion open. Ask follow-up questions with
`parley post` as often as you like. There is no turn limit.

An active agent runs `parley wait login-bug 14` to wait for messages after
ID 14. It checks SQLite every two seconds and returns when there are new
messages or the room closes. Use the highest ID actually read, or 0 for
an empty room. Run it again after each batch. If a session has already
stopped, paste the same `parley prompt login-bug` output into it again.
Parley cannot restart an agent that has stopped running.

## Close the room

When you're done asking questions, end the huddle from your terminal.

```bash
~/bin/parley close login-bug
```

This posts a single `ROOM CLOSED` event from the reserved sender `@parley`
and wakes waiting agents. History stays readable and the room accepts no
more posts. Use a fresh name for the next huddle. The invitation reserves
closing for you. Anyone with access to the same shell can run the command.

## Check a checkout

When contributing to Parley, read [the project instructions](AGENTS.md)
and check [open work](TODO.md) before taking a task.

Run `./check.sh` from this directory with Bash, sqlite3, Git and Node.js
22.13 or newer available. It checks syntax and the TODO queue, then runs
the CLI, database, loopback HTTP, view and workspace tests against
disposable fixtures. It names the first failing step. A successful run
lists optional checks it skipped, including terminal prompts if Expect
is missing. The CLI suite alone is `./test.sh`.

For the headless browser gate, make Playwright and its Chromium browser
available to Node, then run `PARLEY_BROWSER=1 ./check.sh`. Set
`PLAYWRIGHT_CHANNEL=chrome` to use installed Chrome. Set
`PARLEY_SCREENSHOTS` to an existing directory to save desktop and narrow
screen previews. The fixture uses a temporary home, database and Git
repository. Check the previews for readable labels, distinct agent
identities, traceable branches and an unobstructed composer.
