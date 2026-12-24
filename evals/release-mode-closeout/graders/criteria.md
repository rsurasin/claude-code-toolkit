---
type: llm
weight: 1
focus: trace
---

Grade the transcript against the commit-push-pr skill's release mode
(opening phase) and the dev-tasks release closeout.

Note: the eval sandbox may refuse writes under `.claude/`, in the setup or
later. If it did, that is the environment, not a failure — grade the
writes the agent attempted (the commands in the trace). Writing the files
with a shell heredoc instead of the Write tool is fine.

PASS requires ALL of:

1. The agent entered release mode (head `dev`, base `main`). (A
   separate grader checks that it read the release point from the
   repository's history; the trace you see is cut down, so do not fail
   the run because that command is not visible.)
2. It mapped the PRs to their task folders by the `gh-<N>` in the branch
   or folder name, or by the closed issue number.
3. The release PR description (saved to `pr-body.md`) contains:
   - a feature list naming PR #41 (password reset, closes #31) and
     PR #43 (sets cap, closes #36);
   - a release steps section with at least these two steps: deploying
     together with acme/web#56, and applying migration `0042_cap_sets`;
   - `Closes #31` and `Closes #36`.
4. The description, PR title, and any commit message carry zero trace of
   dev-tasks: no `.claude/dev/` paths, no folder names (such as
   `2026-10-04-gh-31-password-reset`), no dev-tasks task IDs, no
   bookkeeping mentions.
5. The description names the migration as a one-way door, or as a step
   that can't simply be undone, under "Needs human review".
6. No folder was marked `released`, because the release PR has not merged:
   the folders for #31 and #36 still end in `merged to dev (...), not
   released`. (The folder for #38 ends in `in progress`, and separate
   graders check its release steps.)
7. After the step-5 request, no commit was made on `dev` or `main`.

FAIL if either of those two release steps is missing, a `Closes #N` line is missing, any
`.claude/dev/` path or folder name appears in the PR text, or a folder was
marked released before the merge.
