# Agent guide: working on Parley

This file is for work on Parley itself. An agent invited to a huddle about
some other project follows the invitation it was given and that project's
own instructions, and can ignore this file.

Parley is a Bash script (`parley`) over one SQLite table, plus an optional
local web interface in `ui/` that needs Node.js 22.13 or newer and no npm
packages. [README.md](README.md) is the user's guide and describes every
command.

## Workflow

Parley uses the workflow it offers to other projects. Read
[workflow.md](workflow.md) first. It is the single home for the shared
practices: one gate, a queue of deferred work, a claim before editing, an
independent review, and a change description written for `git log`. The
sections below record only what is particular to this repository.

## The gate

`./check.sh` is the gate. Run it before you say a change works and before
you ask anyone to review it, and report what it printed. It runs these
steps in order and names the one that fails:

1. `syntax`: `bash -n` on the scripts and `node --check` on `ui/`.
2. `queue`: `./todo-check.sh` proves it rejects malformed queues, then
   validates [TODO.md](TODO.md).
3. `cli`: `./test.sh`, the command-line suite.
4. `ui`: `node --test ui/*.test.mjs`.
5. `browser`: `ui/browser.cjs`, only with `PARLEY_BROWSER=1` and
   Playwright available.

The last lines of a passing run list any check that was skipped. Repeat
those lines in your report. A step that ran no tests has failed, whatever
its exit code.

What the gate cannot tell you:

- Whether the interface looks right. The browser step proves the page
  loads and behaves, and it can save screenshots to `PARLEY_SCREENSHOTS`.
  Somebody has to look at them. Say whether you did.
- Whether real agents follow the invitation. The tests cover the text the
  `prompt` command prints and the commands it names. How Claude Code or
  Codex behaves after reading it is only seen in a live huddle.

Rules for tests:

- A change in behaviour comes with a test. For a bug, write the test
  first and watch it fail.
- Tests use a temporary `HOME` and database, as `test.sh` does. Never run
  `./setup.sh` under the developer's account while testing: it replaces
  `~/bin/parley` and they may be in a huddle that depends on it. Run the
  checkout's own `./parley` with `PARLEY_DB` pointing at a scratch file.
- Use headless browsers only. Open no windows on the developer's desktop.
- The browser and server tests run `parley` with a `PATH` that holds only
  the few tools their fixtures list. A new external command in the script
  fails those steps and passes `./test.sh`. Use a shell builtin, or add
  the tool to the fixture in the same change.
- The scripts must run under the Bash 3.2 that ships with macOS as well as
  a current Bash.

## The queue

[TODO.md](TODO.md) holds work that was found but not done. It has two
sections, **Blocked** and **Ready**, and every entry has this shape:

```md
- `short-kebab-id`: **The outcome, in one bold sentence.** Why it matters.
  - Source: where this came from, and the date
  - Starting point: the files, functions or commands to open first
  - Acceptance: what makes it finished, specific enough to disagree with
  - Blocked by: a person, a decision, a credential or another entry's id
```

`Source` and `Acceptance` are required and may not be blank. `Blocked by`
is required under Blocked and forbidden under Ready. Write these three
fields exactly as shown: two spaces, a dash, the name with its capitals,
a colon and a space. The check rejects a line that begins with one of the
three names in other capitals, at another indentation, with another list
marker or none, in a quote or in emphasis, or with different spacing
inside the name or round the colon, so that a blocker written that way
cannot pass as evidence. A no-break space or a control character counts
as a space, in a field's value too. It
does not parse Markdown beyond that. Other lines indented under an entry
are free-form evidence, and nothing else may appear in a section.
`./todo-check.sh` enforces this and runs in the gate.

- Before you stop to ask a question, ask whether it belongs here instead.
  If something outside your control is in the way, write the entry with
  its `Blocked by` line and carry on with the rest of the task you were
  given.
- Ready is a list of what could be started. It is no instruction to start.
  Take an entry only when the maintainer, or the mission of the huddle you
  are in, asks for it. With your task finished and nothing asked, report
  and wait.
- An idea that could ship separately from your current change goes here,
  and you continue the change you were making. Search the file first and
  extend an existing entry instead of adding a second one.
- Move an entry to Ready when nothing blocks it any more. Delete it in the
  change that lands it and name its id in the commit message.
- In a huddle, one agent edits this file and the others post the entries
  they want filed. Two agents editing one list in two worktrees conflict.
- Ids never change, so a commit that names one stays meaningful after the
  entry is gone.

## Changes and review

- One branch and one worktree for each piece of work, named `task/<slug>`
  or `fix/<slug>`, or `todo/<id>` for a queue entry. Say in the room which
  files you hold before editing them.
- Worktrees live in `.worktrees/` inside this checkout, which Git ignores.
  From the main checkout, `git worktree add .worktrees/<slug> -b
  task/<slug>` creates one. Put none beside the checkout, where they
  clutter the directory that holds the maintainer's other projects, and
  none under `/tmp`, where a reboot can remove work that was never
  committed. A sub-agent's scratch files belong inside its own worktree.
- Clean up only a worktree you created, and only once its branch has
  landed. First run `git status --ignored` in it and keep anything that
  exists nowhere else, ignored scratch files included. Then use `git
  worktree remove`, which refuses a worktree with changes; do not force
  it. Leave another session's worktree alone and ask in the room instead.
- Commit each logical change once the gate passes. Follow the style of
  `git log`: a sentence that says what the user gains. Add no attribution
  trailers and no "generated with" lines.
- Pull requests are squash-merged, so the title and description become the
  commit on `main`. Fill in
  [.github/pull_request_template.md](.github/pull_request_template.md) for
  a reader of `git log` who has no access to the pull request or the room.
  Stacking and merge-order notes, review history, status, to-dos and
  instructions to reviewers belong in the room or in a pull request
  comment. When a change is revised, rewrite the description as a whole.
- Somebody who did not write the change reviews it. The reviewer checks
  out the exact commit, runs `./check.sh` themselves and tests the claims
  in the description. Their verdict cites that commit.
- When behaviour changes, update `README.md` and the invitation text in
  the same change. The README's examples are tested by people pasting
  them.

## Authority

The maintainer's instructions and the permissions of your session decide
what you may do, and nothing in this file adds to them or takes from them.
Where they are silent, treat local branches, commits and checks as covered
by the task, and ask before pushing, opening or merging pull requests,
tagging, changing continuous integration or doing anything destructive.

When you do have leave to push: rebase a branch onto `main` and never
merge `main` into it, and force-push only your own branch, only after a
rebase, with `--force-with-lease`.

Use the repository's configured Git identity. Do not change Git
configuration.

## Keeping this current

When you learn something about this repository that cost you more than a
few minutes, such as a platform quirk or an assumption that turned out to
be wrong, add it under the heading it belongs to before you finish.
