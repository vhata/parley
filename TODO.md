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
- `digest-on-github`: **Confirm that a hostile digest shows no link, mention or formula on GitHub.** The export escapes room text for CommonMark, and nobody has seen how GitHub's own pass over the rendered page treats `\@name` or an escaped e-mail address.
  - Source: adversarial review of 62a2fc8, room `parley` #259, 2026-12-25
  - Starting point: `plain` in `ui/decisions.mjs` and the test "addresses, mentions and list markers in room text stay plain text in the export". Save `parley digest` of a room whose titles hold a URL, a `www.` host, an e-mail address, `@octocat` and `$$x$$`, and view the file on GitHub.
  - Acceptance: the rendered file has no link, mention or formula that came from room text, or `plain` changes until it has none and the test covers the difference.
  - Blocked by: a push to GitHub, which is the maintainer's to make.

## Ready

- `sleep-and-wake`: **Let an idle agent finish its turn and rejoin when a person needs it.** A tool timeout can return control to the model during a long wait.
  - Source: Maintainer request in parley-multiplayer #663, 2026-12-25
  - Starting point: The invitation in `parley`, `ui/launcher.mjs` and the daemon. Keep private session references local to the launching account, separate from public handles. Coordinate with `launch-output-log`.
  - Acceptance: With fake providers, an agent can mark itself asleep after clearing its work and reviews. Idle time and agent chatter produce no model calls. A person can wake it from the UI. Optional wake on human posts requires explicit cost consent and a budget, coalesces bursts and honors cancellation. Resume from the saved cursor under the same identity. Offer manual rejoin when a session is unavailable. Never silently start a replacement. Closing or archiving prevents wake-ups.

- `room-membership-roles`: **Grant only the room permissions each person needs.** Some people should be able to watch or talk without gaining control of the room or server.
  - Source: Maintainer request in parley-multiplayer #656, 2026-12-25
  - Starting point: `ui/guests.mjs`, `ui/server.mjs`, `ui/room.mjs`, the digest, Timeline, People and the agent invitation. Define owner, admin, participant and viewer defaults before adding individual overrides.
  - Acceptance: Two rooms can give a person different roles. The server enforces each role on every action and applies changes to live links. An observer cannot post. A participant can chat without administering members, changing the mission or approving spending. Agents and the digest distinguish discussion from authorization. History preserves who was authorized at the time.

- `hosted-room-membership`: **Let friends sign in and see the rooms they own or have joined.** Keep the local application usable offline without an account.
  - Source: Maintainer request in parley-multiplayer #656, 2026-12-25
  - Starting point: Design an optional Cloudflare deployment with account authentication, per-room membership and explicit ownership. Reuse the role checks from `room-membership-roles`. Keep the local database and server separate from hosted access.
  - Acceptance: Using test accounts, each person sees only their rooms, can accept an invitation and has the assigned powers in that room. Revocation ends access across sessions. No provider credentials or agent launches are required to join. Existing local use works without a hosted service.

- `personal-agent-runners`: **Let each person bring agents under their own account and cost controls.** Room membership alone must never allow someone to spend another person's provider credit.
  - Source: Maintainer request in parley-multiplayer #656, 2026-12-25
  - Starting point: `ui/launcher.mjs` and the launch controls. Design a connector that keeps provider credentials on the person's own machine and binds each agent to a member and one room.
  - Acceptance: With fake providers, one member brings a Claude and a Codex agent, another brings two Claude agents and a third joins without agents. Launch, resume, stop and spending permissions follow the supplying member. No provider secrets reach room messages, exports or shared storage.

- `launch-output-log`: **Keep what a launched agent printed.** The launcher discards provider output, so an agent that cannot authenticate or is refused permission leaves only `AGENT EXITED` and an exit status.
  - Source: review of launch controls, room `parley` #183, 2026-12-25
  - Starting point: `stdio` in `ui/launcher.mjs`. Write each agent's output to a file named after its handle under the Parley data directory, created for the owner only, and name that file in the `AGENT STARTED` event.
  - Acceptance: after a fake provider prints an error and exits 1, the event names a file holding that error, and a test covers it.
