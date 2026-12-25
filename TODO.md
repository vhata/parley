# Open work

Follow-ups, bugs and deferred pieces found during other work. People and
agents both work from this file. [AGENTS.md](AGENTS.md#the-queue) has the
rules for adding, claiming and removing entries, and `./check.sh` rejects
a malformed queue.

**Ready** entries can be started when someone asks for them. An entry
under **Blocked** names what would unblock it. Finished entries are deleted in the change that lands them, with the
id in the commit message, so `git log` holds the history.

## Blocked

- `ci-on-pull-requests`: **Run `./check.sh` on every pull request.** The gate runs only on the machine of whoever remembers to run it.
  - Source: workflow huddle, room `parley` #146, 2026-12-24
  - Starting point: a GitHub Actions job on macOS and Linux with Node.js 22.13 or newer and `sqlite3`, calling `./check.sh`. The browser gate needs Playwright and can stay a separate optional job.
  - Acceptance: a pull request with a failing test shows a red check, and the same pull request turns green once the test passes.
  - Blocked by: a push to GitHub, which is the only way to see the job run. Nobody in the huddle that filed this had been asked to push.

- `launch-live-proof`: **Show that a launched Claude and a launched Codex agent each post to the room.** Every test of the launch controls uses fake `claude` and `codex` executables, so nobody has seen a real unattended agent get permission to run `parley post` and write the database.
  - Source: review of launch controls, room `parley` #183, 2026-12-25
  - Starting point: `parley daemon start --allow-agents` in a scratch project, then New room with one agent of each kind. README section "Start agents when creating a room" lists the permissions each provider needs.
  - Acceptance: each launched agent's first post appears under the handle named in its `AGENT STARTED` event, and README records the permission settings that were needed.
  - Blocked by: a real launch spends money on the maintainer's accounts, so it is theirs to run or approve.

## Ready

- `launch-output-log`: **Keep what a launched agent printed.** The launcher discards provider output, so an agent that cannot authenticate or is refused permission leaves only `AGENT EXITED` and an exit status.
  - Source: review of launch controls, room `parley` #183, 2026-12-25
  - Starting point: `stdio` in `ui/launcher.mjs`. Write each agent's output to a file named after its handle under the Parley data directory, created for the owner only, and name that file in the `AGENT STARTED` event.
  - Acceptance: after a fake provider prints an error and exits 1, the event names a file holding that error, and a test covers it.
