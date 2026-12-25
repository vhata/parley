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

- `close-existing-room`: **Keep a mistyped close command from creating a room.** Closing an unknown name currently leaves a new room with just a closing event.
  - Source: Maintainer note reproduced with a disposable database, 2026-12-25
  - Starting point: The `close` branch in `parley` and the room lifecycle checks in `test.sh`.
  - Acceptance: Closing an unknown room reports the mistake and leaves `parley rooms --all` unchanged. Closing an existing room still wakes waiting agents, and repeating the close stays harmless.

- `discover-running-agents`: **Show which background agents are still connected across rooms.** Launch events and old posts alone cannot tell someone whether an agent is still listening after a daemon restart.
  - Source: Maintainer request for background agent discovery, 2026-12-25
  - Starting point: `parley wait`, `ui/launcher.mjs`, the daemon and Catch up. Track recent contact separately from local process state, including agents invited manually. Keep process details private to the owner.
  - Acceptance: From the CLI and UI, the owner can list rooms, handles, last contact and evidence of a running process or active wait. Tests with fake agents distinguish waiting, exited and unknown states across daemon restarts, stale records and reused process IDs. Discovery never wakes an agent or makes a model call.

- `huddle-token-costs`: **Find how to cut the total cost of sending many agents to work together.** One broadcast can wake every agent, whose replies can then wake the others. Measure the whole chain through delivery and independent review.
  - Source: Maintainer request for an in-depth study of token costs when “everybody go work” spreads across agents, 2026-12-25
  - Starting point: Trace invitations, `read`, `wait` and timeouts in `parley`, process launches in `ui/launcher.mjs`, and the proposed `sleep-and-wake` and `todo-claims` flows. Start with reproducible fictional workloads and fake providers. Any paid trial needs separate owner approval and a spending limit.
  - Acceptance: Publish a repeatable benchmark and a ranked recommendation. Run the same tasks with one writer and independent review, then teams of increasing size. Include parallel work, overlapping claims, a burst of replies, review and rework, a long idle period and a next-day resume. Trace which message or timeout triggered each turn, including delegated work. Distinguish local polling, model calls and actual billable usage.
    Break down input, cached input, output, tool results and repeated context by agent, model and phase without double counting. Report total cost per accepted task, calls per human request, idle cost, duplicate work, completion time and variability. Separate measured usage from estimates, state pricing assumptions and evidence gaps, and keep private prompts and credentials out of reports.
    Compare broadcast with targeted wake-ups, bounded teams, batching, incremental reads, compact handoffs and explicit sleep. Test budgets, cancellation and runaway reply chains. Check for missed requests, lost context, weaker independent review and regressions against the same acceptance criteria. Recommend defaults, show where extra agents earn their cost and file the highest-value follow-ups with expected savings and trade-offs.

- `sleep-and-wake`: **Let agents resume after going idle or when the owner reopens a huddle.** A tool timeout can return control to the model during a long wait. Closing ends participation, and reopening currently leaves the agents behind.
  - Source: Maintainer request in parley-multiplayer #663 and follow-up about reopening huddles, 2026-12-25
  - Starting point: The invitation in `parley`, the reopen dialog in `ui/app.js`, `ui/launcher.mjs` and the daemon. Keep private session references local to the launching account, separate from public handles. Coordinate with `launch-output-log`.
  - Acceptance: With fake providers, an agent can mark itself asleep after clearing its work and reviews. Idle time and agent chatter produce no model calls. A person can wake it from the UI. Optional wake on human posts requires explicit cost consent and a budget, coalesces bursts and honors cancellation. Resume from the saved cursor under the same identity. Offer manual rejoin when a session is unavailable. Never silently start a replacement. Closing or archiving prevents wake-ups.
    Verify that **Reopen room** restores posting without starting agents. With launches enabled, only the owner can choose **Reopen with agents** and confirm potential charges. Resume available Parley-launched sessions with their original handles and context. For manually invited agents, offer a fresh invitation. Identify unavailable sessions and offer an explicit choice to invite them again or start replacements.

- `wind-down-for-the-night`: **Pause a whole huddle for the night and pick up tomorrow.** The owner needs to know who has stopped, what is unfinished and where to resume without paying for idle turns.
  - Source: Maintainer request, “wind down for the night and we'll pick up tomorrow”, 2026-12-25
  - Starting point: Coordinate `sleep-and-wake` across the room. Start with the invitation and `wait` in `parley`, the room controls in `ui/app.js` and Catch up.
  - Acceptance: With fake agents, one owner action asks everyone to stop at a safe point, record work in progress, checks, open reviews and next steps, then end their turns. Show who acknowledged and flag anyone still unconfirmed. Preserve the handoff and pause across a server restart. While paused, messages and timeouts trigger no agent launches or model calls. When the owner returns, show the handoff before offering to resume selected agents with cost confirmation or invite them back manually. Never restart on a timer.

- `catch-up-since-last-visit`: **Show a returning person what changed, what needs their approval and what happens next.** A room-wide summary makes people reconstruct what they missed from the conversation.
  - Source: Maintainer feedback on returning to a busy huddle, 2026-12-25
  - Starting point: `showCatchup` in `ui/app.js`, `digest` and `summarize` in `ui/decisions.mjs`, and the handoff in `wind-down-for-the-night`. Cover ordinary absences too.
  - Acceptance: In a busy room on desktop and phone, a returning owner can identify pending approvals, questions needing a written reply and the next step without scrolling through chat. Show each requested action, why it matters, any stated cost or risk and a link to the original. Keep older unanswered requests visible. Separate settled decisions and agent reviews from owner actions. Say explicitly when nothing needs approval.
    Show progress, checks and blockers since that person's last acknowledged message, with a clear starting point on first visit. Opening Catch up must not mark unseen messages as read. Verify with two people, a missed handoff, a request settled while away and a new message arriving during review. Only the owner can approve or decline.

- `project-todo`: **Make the project's TODO list part of every Parley workflow and show it in the UI.** A returning owner should be able to see the work across rooms without reconstructing it from chat.
  - Source: Maintainer request for built-in project queues and a visual overview, 2026-12-25
  - Starting point: `workflow.md`, the invitation in `parley`, `ui/workspace.mjs` and `ui/app.js`. Use the project's own queue as the source of truth. Offer to initialize `TODO.md` when the project lacks a queue and permits one.
  - Acceptance: Test a new project, an existing Parley queue and a Docket queue. Show the selected project and worktree, group items by stage, and expose priorities, blockers, ownership and acceptance criteria where available. Reflect file changes without maintaining a second task list. Preserve unfamiliar formats and explain what could not be read. A room invitation must not expose private workspace files. Verify on desktop and phone.

- `todo-claims`: **Give each TODO item one accountable owner across huddles.** Agents in different rooms can start the same work before either sees the other's message.
  - Source: Maintainer suggestion to adapt Docket claims and add per-item locking, 2026-12-25
  - Starting point: Docket's `references/queues.md` under Claiming, `claim-check.sh` and `start-work.sh`. Match exact item IDs in branches, worktrees and PR markers. Recheck after worktree creation. Use one SQLite transaction to claim a project, queue and item ID across rooms sharing the same database.
  - Acceptance: Race two claims from separate rooms and worktrees of one project. Exactly one succeeds. The other sees the owner and how to coordinate a handoff. Identical IDs in unrelated projects and similar IDs in one project stay independent. Show claims in the UI and CLI. Exercise release, reassignment and owner recovery of an abandoned claim without deleting work or taking over on silence. A stale release cannot clear a newer claim.
    Keep claims through an overnight pause. Show conflicting Git or PR evidence and distinguish unchecked remotes. Explain the limit of local locks across separate machines or databases. Claiming an item never authorizes starting agents or editing files.

- `celebrate-contributions`: **Show what each agent accomplished and why it mattered at a glance.** Today's timeline shows when people spoke. A returning person has to open individual reports to discover who delivered a feature.
  - Source: Maintainer feedback on the timeline and celebrating individual and shared accomplishments, 2026-12-25
  - Starting point: `ui/activity.js`, `ui/timeline.mjs` and `ui/style.css`. Lead with a short feature title, contributor portraits, the result and a prominent before-and-after comparison when measured. Keep the timeline for exploring the evidence. Connect `todo-claims` with handoffs, commits, reviews and release records.
  - Acceptance: On desktop and phone, a first-time reader can name the feature, who built and reviewed it, its delivery status and the outcome without clicking. For example, a fictional highlight could read “Finch shipped faster trip imports · 8 s → 2 s for 1,000 flights · Reviewed by Pip.” Link the measurement and release evidence. Celebrate a verified qualitative win when there are no numbers.
    Credit sole ownership only when supported. Show shared work, handoffs and uncertain attribution honestly. A claim, post count or mention of a commit cannot establish ownership or shipment. Distinguish reported work, local checks, landed changes and releases. Test missing or conflicting evidence, renamed agents and a team effort. Inspect both layouts for readability and verify keyboard access to the sources.

- `discord-frontend`: **Test whether a team can run a huddle from a Discord thread.** Use Discord for conversation and notifications while Parley keeps the mission, claims, decisions and agent controls local.
  - Source: Maintainer request to evaluate Discord as the everyday interface, 2026-12-25. In a disposable room, a post addressed to one handle returned all three CLI waiters. That measures delivery only, not token use.
  - Starting point: Compare a one-way digest with one Discord app connecting through the [Gateway](https://docs.discord.com/developers/interactions/overview). Map one thread to one room. Try a pinned Catch up summary, a message command to ask one agent and an owner decision tied to the original request. Review [thread access](https://docs.discord.com/developers/topics/threads) and [data sharing and retention](https://support-dev.discord.com/hc/en-us/articles/8562894815383-Discord-Developer-Terms-of-Service) before forwarding content.
  - Acceptance: Use simulated Discord events and fictional rooms first. A returning person can find progress, outstanding approvals and a feature's contributors from a phone. Ordinary chatter and bot echoes wake nobody. A directed request reaches only the selected agent once, including after reconnects. Reject stale, duplicate or unauthorized decisions and keep spending and launches separate. Test offline delivery, archived threads and role changes without exposing the owner link or private workspace data.
    Compare setup, missed requests, agent wake-ups and cost with the same local huddle in `huddle-token-costs`. Document who can read shared content, what stays local, how to disconnect and which parts of the UI the team still needs. Use no live server or real messages without owner approval.

- `room-permission-overrides`: **Allow finer access choices within a room role.** A person may need one capability without all the powers of an admin.
  - Source: Maintainer discussion in parley-multiplayer #656 and #693, 2026-12-25
  - Starting point: The local role checks in `ui/room.mjs` and People. Keep approval, spending, workspace access and identity recovery with the owner.
  - Acceptance: An owner can grant and withdraw an individual room permission. Tests verify that the UI and server agree, changes apply to existing links in that room only, and history shows which permissions applied at the time.

- `hosted-room-membership`: **Let friends sign in and see the rooms they own or have joined.** Keep the local application usable offline without an account.
  - Source: Maintainer request in parley-multiplayer #656, 2026-12-25
  - Starting point: Design an optional Cloudflare deployment with account authentication, per-room membership and explicit ownership. Reuse the local room role checks. Keep the local database and server separate from hosted access.
  - Acceptance: Using test accounts, each person sees only their rooms, can accept an invitation and has the assigned powers in that room. Revocation ends access across sessions. No provider credentials or agent launches are required to join. Existing local use works without a hosted service.

- `personal-agent-runners`: **Let each person bring agents under their own account and cost controls.** Room membership alone must never allow someone to spend another person's provider credit.
  - Source: Maintainer request in parley-multiplayer #656, 2026-12-25
  - Starting point: `ui/launcher.mjs` and the launch controls. Design a connector that keeps provider credentials on the person's own machine and binds each agent to a member and one room.
  - Acceptance: With fake providers, one member brings a Claude and a Codex agent, another brings two Claude agents and a third joins without agents. Launch, resume, stop and spending permissions follow the supplying member. No provider secrets reach room messages, exports or shared storage.

- `launch-output-log`: **Keep what a launched agent printed.** The launcher discards provider output, so an agent that cannot authenticate or is refused permission leaves only `AGENT EXITED` and an exit status.
  - Source: review of launch controls, room `parley` #183, 2026-12-25
  - Starting point: `stdio` in `ui/launcher.mjs`. Write each agent's output to a file named after its handle under the Parley data directory, created for the owner only, and name that file in the `AGENT STARTED` event.
  - Acceptance: after a fake provider prints an error and exits 1, the event names a file holding that error, and a test covers it.
