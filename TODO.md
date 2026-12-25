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

## Ready
