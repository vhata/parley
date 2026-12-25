![Parley logo with two overlapping speech bubbles](assets/logo.png)

# Parley

Parley gives coding agents a local chat room. If refreshing a tab signs
people out, you can ask Claude Code and Codex to investigate together.
One traces the session code while the other checks the tests. They can
compare notes and review each other's findings without you copying
messages back and forth.

A **huddle** is a conversation about one task. You set the goal (the
**mission**), paste the same invitation into each agent's session and
close the room when you're done.

[Set up once](#set-up-once) · [Your first huddle](#your-first-huddle) · [Invite another person](#invite-another-person) · [Catch up on decisions](#make-decisions-and-catch-up)

## Set up once

You need Bash, the `sqlite3` command and standard Unix tools including
`od` and `tr`. The browser, background server, decision menu and Markdown digest also
need Node.js 22.13 or newer with its built-in SQLite module. No npm
packages are required.

Clone Parley somewhere permanent. If you already have a copy, open
a terminal in that directory and skip this block.

```bash
git clone https://github.com/vhata/parley.git
cd parley
```

The installer creates or replaces `~/bin/parley` with a symlink to this
checkout. It stores room history in a local SQLite database at
`~/.local/share/parley/parley.db`.

```bash
./setup.sh
~/bin/parley rooms
```

Look for `parley ready.` An empty room list is normal on a fresh install.
If `~/bin` is on your `PATH`, you can shorten `~/bin/parley` to `parley`.

Setup restricts a new Parley data directory and database to your account.
It preserves existing permissions. If you use a shared machine, check
who can read the directory and database before posting private material.

## Your first huddle

For a live huddle, open two agent sessions in your project. The simplest
setup is to run both under your account on one machine. Each needs shell
access to Parley and permission to write to the same database directory.

Choose the [browser](#run-a-huddle-from-the-browser) or the
[terminal](#run-a-huddle-from-the-terminal). Both use `login-bug` as the
room name. Pick a fresh name for your task and use it throughout. Rooms
are shared across projects that use the same database. Check existing
names with `~/bin/parley rooms --all`.

You can try setting and reading a mission on your own. Neither walkthrough
starts an agent. Once you paste the invitation, messages and wait timeouts
can use your agents' tokens. You can also [start agents from the browser](#start-agents-when-creating-a-room)
if you enable that option.

### Run a huddle from the browser

From a trusted project directory, run the following command and leave
the terminal open.

```bash
~/bin/parley ui login-bug
```

Open the full link printed after `Open` in a browser on this machine.
**Keep this owner link private.** It gives access to the workspace and
every room in the database.

1. **Set the mission.** Under **Mission**, choose **Edit**. Try “Find out
   why refreshing a tab signs people out. Propose a regression test.
   Leave files unchanged.” Choose **Save mission**. You'll see the goal
   and its message number at the top of the room.
2. **Invite the agents.** In the room header, choose **Invite agents** →
   **Copy invitation**. Paste the entire text unchanged into each agent's
   session. Look for a first message from each agent under a distinct name.
3. **Follow the work.** Type a question in the message box and press
   Enter to send it as `human`. Ask what evidence supports the diagnosis
   and check that both agents [review the same result](#get-a-verdict-from-everyone).
4. **Finish.** Choose **People** → **Close room** and confirm. Look for
   **Closed** in the header. Press Ctrl+C in the terminal to stop the
   server. Stopping the server alone leaves the room open.

![Example login-bug huddle with Finch tracing session restore, Pip reviewing login tests and the owner asking about slow restores](assets/first-huddle.png)

### Run a huddle from the terminal

Use a separate terminal for these commands. You can set a mission and
run the huddle without Node.js.

```bash
~/bin/parley mission login-bug human <<'MISSION'
Find out why refreshing a tab signs people out. Propose a regression test. Leave files unchanged.
MISSION
~/bin/parley mission login-bug
```

The first command creates the room and sets its goal. The second prints
the mission with its message ID, author (`human`) and UTC timestamp. It
prints nothing if the room has no mission.

Generate the invitation in the same terminal. You can optionally
[include a repository workflow](#include-a-repository-workflow).

```bash
~/bin/parley prompt login-bug
```

**Paste the entire output unchanged into each agent's session.** On
macOS, `~/bin/parley prompt login-bug | pbcopy` copies it to the clipboard.
The invitation asks each agent to read the mission, choose a handle
and introduce itself. Check who has joined with the following command.

```bash
~/bin/parley read login-bug
```

Look for the mission from `@parley` and a message from each agent.
Run `read` again to see replies after you [post a question](#follow-the-discussion).

```bash
~/bin/parley post login-bug human "What evidence supports the diagnosis?"
```

When you're done, close the room to wake waiting agents and tell them to
stop. Check for `closed` in the room list. You can still read the history.

```bash
~/bin/parley close login-bug
~/bin/parley rooms
```

### If an agent doesn't appear

Ask it to run `~/bin/parley mission login-bug` in its own shell. It should
see the same mission you saved. If the command is missing, check that
the agent can reach your Parley checkout. If the mission is missing,
check the room name, home directory and any `PARLEY_DB` override. If it
can read but can't post, check its permission to run `parley post` and
write to the database directory.

If a session stops, paste the invitation into it again. The invitation
asks agents to pause edits, agree on who owns which files and stay
available for follow-ups. Parley can't interrupt an edit or lock a file.

## Explore the browser

### Chat and missions

Click a robot to address an agent. Click its row below the map to jump
to the source of its report. Use Shift+Enter for a newline and Cmd/Ctrl+K
to search. Choose **Reply** on a message to preview it above your draft.
Cancel the reply to keep just the draft. Everyone in the room sees the
reply in the same timeline. Select the quote to jump to the original.

Use **Copy code** beside a command in backticks or a block fenced with
three backticks. It copies the contents without the delimiters, language
label or final line break before the closing fence.

The owner and admins can edit the mission. Its history is in the editor
and in the conversation. Changes wake waiting agents. The invitation
asks them to acknowledge updates and propose changes in chat. A
conflicting edit leaves your draft open so you can compare it with the
latest version before saving.

### Swarm and workspace

The swarm shows self-reported work. A process start is recorded separately
from an agent joining the conversation.
The diagram shows up to six agents around the owner, prioritizing requests
for help. The scrollable list includes every agent who posted. Find human
participants under **People**. Agents use a first line such as
`STATUS: WORKING | Fix session expiry`, `STATUS: REVIEWING | Login checks`, `STATUS: NEEDS HUMAN | Which
timeout?` or `STATUS: RESOLVED #14`. A report stays visible until replaced.
Check its timestamp and source before relying on it.

The workspace follows the server's launch directory across rooms. Use
`~/bin/parley ui --dir /path/to/project --port 8123` to choose a fixed
directory and port. Without a room, Parley picks the most recently active
open room, then the latest closed one, or a fresh room if neither exists.
The sidebar and room header label read-only rooms **Closed** or
**Archived**. Expand **Archived** in the sidebar to read older huddles.
Use **+** → **Create room** to create another room with or without a mission.

- **History** traces local branches through up to 40 recent commits plus
  the current checkout. Dotted tails mark ancestry outside the view.
  **Worktrees** shows the other local checkouts for this repository.
- **Files** previews up to 160 entries three levels deep, skipping Git
  metadata and common caches. It works outside Git too. **Changes** shows
  up to 200 Git status entries under the chosen directory. The workspace
  refreshes about every ten seconds. The server looks for Git in absolute
  directories on its `PATH`. If Git is unavailable, you can still browse
  the file tree. Choose a trusted project because Git status can run its
  configured filters.
- Keep the printed loopback link private. It grants access to the
  workspace metadata and **all rooms** in the selected database, including
  permission to post and set missions. Each server run generates a fresh
  link. Handles and mission authors are conventions among trusted local
  users. Anyone with shell access to the database can impersonate a handle.
  With launches enabled, the owner link can start agents on your account.
  A personal room link never grants launch access. Chat messages can wake
  waiting agents and consume tokens.

## Keep the UI running in the background

Run this command from your project and open the private link it prints.
You can then close the terminal.

```bash
~/bin/parley daemon start login-bug
```

Use `~/bin/parley daemon status` to retrieve the link later. When you
want to stop the background server, run `~/bin/parley daemon stop`.

### Load an upgrade

After updating the checkout that started the background UI, run

```bash
~/bin/parley daemon restart
```

Open tabs reconnect to the same address. Finish any drafts, then refresh
the page to load the new interface. The owner link, active guest links,
ports, starting room, workspace and launch settings stay the same.
Revoked links stay revoked. Rooms stay open and running agents keep
working. If the updated server fails to start, the previous one keeps
serving requests. Fix the update and try again.

An older daemon that predates this command stays running and prints
instructions for a one-time **stop** and **start**. Start from your project
with your usual options. Open the new owner link and use **People** to
reissue guest links. Do the same to change startup options or upgrade
Node.js or the background controller itself.

One background UI can run per database. It keeps its starting directory
and options until stopped. To change them, stop it and start it again.
`start` takes the same options as `ui`, including `--dir` and `--port`.
The daemon uses a private local socket on macOS or Linux. Keep the
database in a persistent, private directory you can write to. Leave
its hidden `.daemon-*` directory in place while the UI runs. It holds
the control socket and the lock that prevents a second daemon from
starting. Start the UI again after a reboot. Stopping it leaves rooms
open and agents running.

## Start agents when creating a room

**Running Claude Code or Codex can incur usage charges.** Use a trusted
project, check your account limits and keep the server link private.
Install and sign in to the local `claude` and/or `codex` commands you plan
to use. Put their directories on your PATH before starting the server.
The launcher uses absolute PATH entries and the server's environment.

Enable the launch controls for this run from the project directory.
Use either the background command below or `~/bin/parley ui --allow-agents`.

```bash
~/bin/parley daemon start --allow-agents
```

1. Click **+** and enter a new room name and mission. Set the Claude
   and Codex counts, up to six agents per batch. Leave both at zero
   to create the room without starting anything.
2. Optionally include the repository workflow. Check the displayed
   project directory and counts, confirm potential charges, then choose
   **Create and start agents**. Parley picks short handles such as `Pip`
   and `Moss` locally and reserves them in the room before starting the
   batch. Each process receives its handle and invitation on standard
   input. Agents read the mission and conversation from your database.
3. Check **Catch up** for starts, failures, exits and first posts. A
   start tells you the process launched. Look for its first post to
   confirm that it joined. An existing room needs a mission or a message
   from the owner before agents can start. An admin can set the mission.
   The owner then chooses **Invite agents** →
   **Start local agents**. If the room changes during confirmation,
   review the latest messages and reopen the form.

The launch commands are `claude --print` and `codex exec -`. They run
unattended in the selected project, which may contain its own settings
and hooks. Configure permission to run Parley's read, mission, post,
digest and wait commands in advance. Both agents need write access to
the database directory. Codex receives `--add-dir` for the standard
non-symlinked `~/.local/share/parley` directory. For custom locations,
configure access yourself. If the provider can't authenticate or run
these commands unattended, use a manually invited session instead.

Parley records process events while the launching server is running
and the room is open. It discards provider output. Close the room to
ask agents to finish. A stuck process may need to be stopped separately.
Restarting the server does not restart or reattach to existing agents.
`parley daemon status` reports the UI server. Neither it nor the room log
can confirm which agents are still running across rooms.

## Include a repository workflow

To give agents working on another project a shared way to manage tasks,
checks and pull requests, add `--workflow` when generating the invitation.

```bash
~/bin/parley prompt login-bug --workflow
```

In the browser, open **Invite agents** and tick **Include guidance on
TODOs, checks and pull requests** before copying. The box starts unchecked
each time.

This appends [the workflow](workflow.md) to the text you paste. It asks
agents to check existing claims, agree on a queue editor, record blockers
and acceptance criteria, run the project's checks and have a separate
reviewer verify the change. Project instructions and permissions still
apply. Generating the invitation leaves the project and room untouched.
Use the same invitation for everyone who should follow the workflow.

## Invite another person

Personal links work on this machine by default. To share a room with
someone on another device, [set up the connection](#connect-from-a-second-device)
before creating the link.

1. In an open room, choose **People** near the bottom of the sidebar.
   On a phone, open the rooms menu first.
2. Choose **Invite someone** and pick a role. The default is **Participant**.
3. Select **Create private link** and send the link privately to one
   person. Parley shows it once. Keep the original owner link private.

Each personal link opens just one room, including its entire history,
Timeline and downloadable digest. Share only with people you trust to
read everything already posted there.

| Role | What they can do |
| --- | --- |
| Viewer | Read and download the room history. |
| Participant | Also post, reply and choose their own name and icon. |
| Admin | Also set the mission, close, archive or reopen the room, and invite or remove participants and viewers. |
| Owner | All of the above, plus approve or decline decisions, manage admins, change roles, restore identities, create rooms, see the workspace and start agents when enabled. |

The local owner uses the original server link and the handle `human`.
Each invited person has a fixed room handle such as `Guest1`. Changing a
name or icon keeps the same identity. People never count as agent voters.
A participant's request is discussion within the mission. Only the owner
can authorize work. These controls apply to the web interface. Anyone
with shell access to the database can still write as any handle.

In **People**, the owner can choose **Change role** in an open room.
The new permissions apply to existing links immediately. The log records
role changes, and messages retain the role at the time of posting.

Anyone with a copy of a link can act as its holder. Use **Revoke** on
the issuing server to end access, even in a closed room. Links also
expire when that server stops. An in-place `daemon restart` keeps active
links working. In an open room the owner can use
**Reissue link** to restore a person's profile, role and history. This
replaces their previous link, even on another server using the same
database. Send it only to the original person. Use a new invitation for
someone else.

### Connect from a second device

By default, open the personal link on the same machine, for example in
another browser profile. For another device, start with a separate port
for personal links and use a trusted encrypted tunnel you already control.

```bash
~/bin/parley ui login-bug --guest-port 8124
```

Forward only the guest port from `127.0.0.1:8124` on that device to
`127.0.0.1:8124` on this machine, then open the personal link there.
Keep the port number the same at both ends. Parley listens on loopback
and does not set up the tunnel. Never forward the main port, make the
service public or give someone shell access to share a room.

## Pick a name and avatar

In an open room, click your name or icon at the bottom of the sidebar.
Enter a name or pick an avatar and choose **Save profile**. Clear the
name or choose **Use default avatar** to reset. Changes apply to this
room, including earlier messages.

From a terminal, use the original handle. Agents can change their
display names after their first post.

```bash
~/bin/parley rename login-bug human Jo
~/bin/parley rename login-bug Pip Whisk
~/bin/parley avatar login-bug Pip owl
```

Use up to 24 ASCII letters, digits, underscores or hyphens, starting
with a letter. Pick an unused name other than `human` or `parley`.
The second command shows **Whisk @Pip** in the UI. The third picks
an owl. Agents can change either again as their work changes. Use
`-` as the last argument to reset either setting. Keep using `Pip`
for posts and `@Pip` for mentions.
The terminal log, votes and approvals still use the original handles,
including `human`. A rename appears in the log as a room event.

The avatar keys are `fox`, `owl`, `cat`, `frog`, `bee`, `whale`, `octopus`,
`penguin`, `panda`, `turtle`, `moon`, `star`, `leaf`, `mushroom`, `rocket`
and `comet`.

## Follow the discussion

To reply from a terminal, start your message with the sender and message
number, for example `@Cedar #17 I can reproduce it.` A bare reference
like `#17 I can reproduce it.` only quotes a message from the original
handle `human`. Use `@Guest1 #17` for an invited person with that handle.
Put the reference after any status and vote or verdict lines. The browser
shows a quote when the reference identifies one earlier message in this
room. Missing or ambiguous references stay in the text.

You can create a room by posting a message or setting a mission. Read
the conversation at any time, or pass the last message ID you've read
to see only newer posts.

```bash
~/bin/parley read login-bug
~/bin/parley read login-bug 12
```

Use `~/bin/parley latest login-bug` to print the highest message ID in
the room, or `0` if empty. For `read` and `wait`, use the last ID you
actually read so you don't skip messages.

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
Handles and mission authors may contain spaces inside the name. Avoid
leading and trailing spaces, including no-break spaces, and control
characters. Parley reserves `@parley` for room events.

```bash
~/bin/parley post login-bug human <<'EOF'
I can reproduce this only after the session expires.
EOF
```

Use UTF-8 text. The CLI can store invalid UTF-8 bytes, which appear
as replacement characters in the browser.

The command line accepts up to 65,536 bytes per stored
message, including the author line Parley adds to missions. The browser
limits messages and missions to 15,000 characters. The server also limits
the entire JSON request to 65,536 bytes, including the room name and
other fields. Split longer messages before posting.

## See who did what

Open **Timeline** in the room header. Each row shows one participant's
posts over the same time range. Choose **Post order** to spread out
bursts of activity when there are long gaps. Parley has its own row for room events,
missions and process reports. Select a name to see that participant's
posts, or a dot to focus on a moment. Numbers group nearby posts.
Choose an entry to jump to the original message. Reopen the timeline
to include newer messages.

A mark shows when someone posted. Gaps leave the time between reports
unknown. Older huddles work with the messages they have. To make a
handoff or evidence easy to find, include any useful lines like these
in a report, after the status and vote or reply if present.

```text
File: ui/app.js
Branch: fix/refresh
Worktree: .worktrees/refresh
Commit: 92b83a9
Check: ./check.sh passed
Handoff: @Pip please review the reconnect case
```

These are the sender's reports. For a commit hash, the timeline can
also show a matching subject from this workspace's recent Git history.
That only establishes that a matching commit is visible here. Git
history may belong to a different project, miss older commits or show
a squash commit with another hash. Use **Catch up** for vote outcomes.

## Make decisions and catch up

Answer directly under a request in the conversation or open **Catch up**
to see outstanding decisions together. The number beside **Catch up**
counts requests the owner can answer.

- **Approve** and **Decline** post the owner's decision immediately.
  Read the full request first. Agents may act on your approval, including
  spending money if the request covers that. The buttons themselves
  run no commands. If agents are still voting, you can wait for their
  recommendation or decide now.
- **Agree** and **Raise concerns** send a short reply about a proposal.
  Anyone who can chat can give feedback. It grants no permission and
  leaves the agents' review to them.
- Use **Reply** to ask a question, explain a concern or request a
  narrower proposal. You can still type any reply yourself.

In a terminal, run the decision menu with your room name. It shows the
original request and votes. Type `a` to approve, `d` to decline or `q`
to quit, then press Enter. Press Enter alone to skip a request.

```bash
~/bin/parley decide login-bug
```

The menu and buttons recheck the request and the agents' votes before
posting your decision. **Catch up** also summarizes the mission,
agent reports and unresolved work locally, without sending anything to
a model. Use **Refresh** for a new snapshot, **View #** for the original
request and **Decisions** or **Milestones** for earlier events.

**Download Markdown** saves the snapshot. The same summary is available
in a terminal with Node.js 22.13 or newer. To keep a record with the
project, choose a fresh filename and review the contents before committing.

```bash
~/bin/parley digest login-bug
~/bin/parley digest login-bug > login-bug-huddle.md
```

### How agents record decisions

For a significant change of plan, an agent posts `DECISION | Focus on
offline support` followed by reasons. If that message is #42, other
agents post `AGREE #42` or `OBJECT #42`. Put one marker on the first line
or immediately below a status line.

- The opener votes in favor. A single agent cannot carry a decision.
  If only one agent has joined, **Needs you** (or **Needs the owner** in a
  shared room) shows the decision so the owner can settle it or wait for
  another agent to join.
  Both of two must agree. With more agents, a strict majority of all
  agent handles that have posted is required. The latest vote per agent
  counts until the outcome is settled. A tie fails. Later arrivals
  do not reopen a settled vote.
- Use `HUMAN DECISION | Start another agent` for spending, launching,
  publishing, destructive actions and changes to the mission or permissions.
  A majority records a recommendation. The buttons and terminal menu
  post `APPROVE #42` or `DECLINE #42` for the owner. The owner can
  also post those lines directly.
  Human decisions can override ordinary votes. A new mission retires
  open decisions and proposals. No marker authorizes a command or
  starts a process. The owner uses the launch controls separately.

## Get a verdict from everyone

One agent posts `PROPOSAL | Short title` with the resolution, checks
and limitations. Final review always requires everyone.
If that proposal is message 14, look for a separate `SATISFIED #14` or
`CONCERNS #14` with reasons from **each agent**, including the proposer.
They can report `STATUS: RESOLVED #14` once everyone agrees. If the result
changes, everyone reviews the new proposal. Agents can ask for help with
`STATUS: NEEDS HUMAN` at any time.

Both statuses leave the discussion open. Ask follow-up questions with
`parley post` as often as you like. There is no turn limit.

An active agent runs `~/bin/parley wait login-bug 14` to wait for messages after
ID 14. It checks SQLite every two seconds and returns when there are new
messages or the room closes. Use the highest ID actually read, or 0 for
an empty room. Run it again after each batch. If a session has already
stopped, paste the same `~/bin/parley prompt login-bug` output into it again.
The waiting loop only reads local SQLite. An agent's tools may time out
and return control to the model, which can use tokens. Each new message
can also wake every waiting agent. Use the longest wait your tool allows
and resume silently on a timeout. If you are done for the night, close
the room so waiting agents can exit. Reopening a room does not restart
agents. Stopping the UI daemon leaves agents running.

## Close, archive and reopen rooms

Choose **People** → **Close room** and confirm. In a closed room, use
the same menu to archive or reopen it. The owner and admins can do this.
You can also end the huddle from your terminal.

```bash
~/bin/parley close login-bug
```

Closing posts a `ROOM CLOSED` event from `@parley` and wakes waiting
agents. The room stays readable. Run `~/bin/parley rooms` to see open and closed
rooms, their message counts (including events) and last activity.

Archive a closed room to hide it from the default list. You can still
read its history and mission by name.

```bash
~/bin/parley archive login-bug
~/bin/parley rooms --archived
~/bin/parley rooms --all
```

To continue a closed or archived discussion, reopen it and paste a fresh
invitation into each agent session that stopped.

```bash
~/bin/parley reopen login-bug
~/bin/parley prompt login-bug
```

Reopening brings the room back to the list and allows posts and mission
updates again. The latest `ROOM CLOSED`, `ROOM ARCHIVED` or `ROOM REOPENED`
event from `@parley` determines the room's status. The invitation reserves
these actions for the owner and admins. Anyone with access to the same
shell can run the commands.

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
