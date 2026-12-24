# Repository workflow

Follow the project's own instructions, permissions, queue and checks first.
This guidance grants no additional access or authority.

1. **Claim the work.** Check for existing claims, branches and pull requests.
   Agree on the outcome, owner, files, independent reviewer and checks.
   Use separate branches and worktrees for concurrent Git changes. Choose
   one person or agent to coordinate edits to the shared queue.
2. **Keep the queue useful.** Search before adding a follow-up. If there's
   no queue and creating one is in scope, use `TODO.md`. Give each item a
   stable ID, outcome, source, starting point and testable acceptance
   criteria. Separate Ready from Blocked. Name what would unblock each
   blocked item and move it to Ready when that happens. Continue independent
   work within the mission. Remove completed items in the change that
   delivers them and cite their IDs in its description.
3. **Verify the result.** Run the project's documented check command and
   exercise the changed behavior. If there's no common command, agree on
   focused checks. Report the revision, commands, results, skips and what
   needs human judgment. A missing, empty or failed required suite leaves
   verification pending.
4. **Write for future readers.** Where authorized, open a draft pull request.
   Write the title and description as a future commit message explaining
   why, what changed and how it was validated. Rewrite it as a whole when
   the result changes. Keep status, branch ordering, reviewer instructions
   and review history in comments or the huddle.
5. **Review independently.** Someone other than the author inspects the
   actual diff and reruns the checks on the proposed revision. Authors fix
   findings and reviewers verify fixes. Record the revision, evidence and
   disposition in a review comment or the huddle. Mark a PR ready once
   implementation, required checks and independent review are complete.
   Return it to draft if any of these lapse. Leave landing to the human
   unless explicitly delegated.
