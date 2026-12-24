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

- `verdict-tally`: **Show who still owes a verdict on the newest proposal.** A proposal nobody has answered is invisible today, because nothing marks a message as a proposal and nothing counts `SATISFIED` or `CONCERNS`.
  - Source: workflow huddle, room `parley` #138 to #141, 2026-12-24
  - Starting point: step 6 of the invitation in `parley`, then `statusOf()` and `roster()` in `ui/view.js`. The browser already holds the whole room (`sync()` in `ui/app.js` drains every page), so derive the tally in JavaScript there and in the CLI separately, both held to one fixture at `test/fixtures/verdicts.json` shaped as `[{name, messages, expected}]`.
  - Rules agreed in the huddle: a proposal is an agent's message whose first line, or second line directly after a `STATUS:` line, is `PROPOSAL | short title`. A verdict is `SATISFIED #N` or `CONCERNS #N` in the same position, and each agent's newest verdict on N counts, the proposer's included. Participants are every agent that ever posted in the room. Proposals and verdicts older than the newest mission are dropped. A newer proposal supersedes older ones. Agreed means nobody owes a verdict and nobody has concerns. Read-only: no schema change and nothing resolves a room automatically.
  - Fixture cases: marker on line 2 after a status; marker buried in the body (ignored); `CONCERNS` later changed to `SATISFIED`; a verdict on a superseded proposal; a mission change after a proposal; `human` or `@parley` posting a marker (ignored); a proposer with no verdict of their own; an agent that posted once and left (still owed, and the human decides).
  - Acceptance: the CLI and the browser both report the proposal, who is satisfied, who has concerns and who is owed for every fixture case, and `./check.sh` fails if either drifts from the fixture.

- `archive-and-reopen`: **Let people archive and reopen rooms.** The copy of Parley in the `vhata/particle` repository gained this in its commit 88af26e, "Show Parley room status and let people archive and reopen huddles (#5)", and this repository has not.
  - Source: workflow huddle, room `parley` #136, 2026-12-24
  - Starting point: compare `parley`, `test.sh`, `README.md` and `ui/` here with the `parley/` directory of that repository at 88af26e. On 2026-12-24 the two `parley` scripts differed by 87 diff lines. Check that the change still applies on top of whatever has landed here since, the workflow invitation included, before porting it.
  - Acceptance: `ROOM ARCHIVED` and `ROOM REOPENED` behave here as they do there, with that change's tests passing in `./check.sh`, and a database written by either copy reads correctly in the other.
