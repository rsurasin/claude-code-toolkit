---
name: dev-tasks
description: >
  Maintain gitignored task context files (plan.md, context.md, tasks.md) under
  .claude/dev/ across sessions: immutable accepted plans, same-turn product
  decision records, status tracking through PR/merge/release, and release steps.
  Works an accepted plan's tasks one by one and hands the branch to
  commit-push-pr. Use when starting/resuming non-trivial work, when told to
  work the tasks or execute a plan, or when a product decision is made. To
  close out a release, or a PR merged into the default branch, use
  commit-push-pr, which calls this one.
---

# Dev Tasks Skill

Dev-tasks stores repo-local, **gitignored** working state under `.claude/dev/`
so context survives across sessions without polluting git history. Route
personal cross-repo preferences to native auto-memory and team-enforceable
rules to `sharpen` (`AGENTS.md` / `.agents/rules/`).

## Hard Boundaries

- **Task folders live in the main checkout,** never in a linked git worktree:
  removing the worktree would delete them without a warning. Create a folder at
  the exact path `folder-path` prints. Folders already in a worktree stay usable
  from there.
- **Asked for a worktree, run `git worktree add` and work in it by path.** Never
  use Claude Code's `EnterWorktree` tool: it isolates the session, and edits to
  the main checkout are then refused.
- **Already isolated** (only if started with `claude --worktree`, or if
  `EnterWorktree` ran; a `cd` into a worktree doesn't count): the one exception
  to the main checkout. Keep the task folder in this worktree's `.claude/dev/`,
  under the category and name `folder-path` prints, and don't write to the main
  checkout through the shell. Before creating it, run `git check-ignore -q
  .claude/dev/` here, and if that fails add the entry to this worktree's
  `.gitignore`: `status` checks only the main checkout's until the folder exists.
  End by reminding the user to copy the notes before removing the worktree, with
  this command, both paths filled in:
  `mkdir -p <main>/.claude/dev && cp -Ri <worktree>/.claude/dev/. <main>/.claude/dev/`
  Tell them that if it asks to overwrite a file, they should answer `n` and merge
  the two by hand, since both may have new entries.
- **Gitignore & zero-trace separation:** ensure `.claude/dev/` is in the
  `.gitignore` of the checkout the folder is in (`status` checks it and names
  the file to fix); never stage or commit task files, and never reference
  `.claude/dev/` paths or dev-tasks IDs in code, comments, commits, or PRs
  (external GitHub `#N` / Jira IDs are fine).
- **Same-turn decision records (top priority):** whenever a product decision or
  intended-behavior call is settled in conversation, append a decision record
  under `## Decisions` in `context.md` **in the same turn** before moving on
  (if no folder is active, ask which task it belongs to or create one).
- **`plan.md` is immutable once accepted:** edit it only while planning. Every
  later change goes in `context.md`: accepted scope additions or behavior
  changes as a decision record under `## Decisions`, and what the user or you
  defer or leave out of scope under `## Plan Changes` (never scope). Review
  findings, out-of-scope ones too, go under `## Review Fixes` in `tasks.md`.
- **`context.md` is append-only:** never delete or overwrite prior entries;
  timestamp entries in UTC ISO 8601 (`date -u +%Y-%m-%dT%H:%M:%SZ`).

## Folder Structure & Creation

Categories: `features/`, `fixes/`, `refactors/`, `chores/`, `research/`
(spikes always go in `research/`). Before creating a task folder, always get
its path from the bundled script, never by hand: it finds the main checkout,
sets today's UTC date and validates the slug and issue number (if `node` is
missing, use `date -u +%Y-%m-%d`, and the first path in `git worktree list`, or
the current checkout if that one is marked `(bare)`):

```bash
node <skill-dir>/scripts/dev-tasks.js folder-path --category <category> --slug <slug> [--issue <N>]
```

Layout: `.claude/dev/<category>/<YYYY-MM-DD>-[gh-<N>-]<slug>/` (keep creation
date fixed forever; `gh-<N>-` matches `commit-push-pr`'s `<type>/gh-<N>-<slug>`
branch, without copying the date to the branch):
- `plan.md` — Goal, Approach, Key Decisions (links to `context.md` records made
  during planning), Files to Modify/Create, Open Questions (keep <200 lines).
  The plan lives here whether or not Plan Mode was used. For a complicated
  feature or bug fix, run `review-plan` on it before the user accepts it.
- `context.md` — Relevant Code, Constraints, Gotchas, `## Decisions`,
  `## Plan Changes`, `## Session Log`. Each decision record includes:
  `### <Title> (<UTC ISO 8601>)` with **Decision**, **Context**, **Options
  considered** (each with pros/cons; never invent undiscussed options; if only
  one came up, write "only this option was discussed"), **Chosen and why**,
  **Trade-offs accepted**, **Revisit when** (if no condition came up, write
  "not discussed" or a suggestion labelled "(proposed by the agent)": a record
  holds only what was decided), **Where it lives** (propose promoting durable
  rules to committed docs only with consent).
  To supersede a decision, append a new record with `Supersedes:` and add one
  `Superseded by:` line to the old record.
- `tasks.md` — In Progress, Done (UTC-timestamped), Blocked, `## Review Fixes`
  (every review finding and what became of it; audit record, not scope),
  `## Release Steps` (deploy pairings, migrations, flags, secret key names —
  never secret values — or `None`), ending with the fixed `Status:` last line.

## Work the Tasks

When the user says to work an accepted plan ("work the tasks", "execute the
plan"). That covers opening its PRs, never merging them. The `commit-push-pr`
skill defines "unattended", "best judgment" and the one-way doors, and ships the
work: invoke it for any of these, instead of opening its file (where skills can't
be invoked, read its `SKILL.md` and follow it).

**With no accepted plan, a best-judgment run** makes one after step 1: create the
task folder, write `plan.md`, run `review-plan` on it and follow its verdict. If
no approach survives the review, stop and report. Otherwise the plan counts as
accepted: note in the Session Log that the user hasn't seen it.

1. **Check the base, once:** create the work branch from the freshly fetched
   base branch and run the repo's check command (from `AGENTS.md` or
   `CLAUDE.md`) before the first edit. If it fails, stop: propose fixing the
   base as its own task, and start nothing on top of it. Skip this when the
   branch already has commits.
2. **Work each task, in plan order:**
   - implement that task and nothing else, with its tests;
   - run the check and read its output. Fix the code until it passes, and
     never weaken a test to get there;
   - move the task to Done in `tasks.md`, and log what the next session needs
     to know in `context.md`;
   - commit it by the repo's commit rules.
3. **Stop at what isn't yours to decide:** a one-way door (such as a
   migration, a public API or an auth change), a new dependency, or product
   behavior the plan doesn't settle. Finish the tasks that don't depend on it,
   then ask, and leave this one under In Progress. Unattended, move it to Blocked
   with the question instead. A best-judgment run settles what that mode allows,
   in a decision record that says "decided for the user" under **Chosen and why**.
4. **Built-in reviews** (`/code-review`, `/security-review`) are optional, for a
   risky task: CI reviews the PR anyway. Log findings under `## Review Fixes`.
5. **Ship** with `commit-push-pr` when every task is done or blocked. Put a
   blocked task's question under the PR's "Needs human review". If nothing was
   finished, report instead. Never file an issue for what is left unless asked.

**A plan with several phases** is one branch and one PR per phase. When a
phase's PR has been through its review, go on with the next phase:
- **It doesn't need an open PR's code:** start again at step 1, from the base.
- **It does, or you aren't sure:** branch from the open PR's branch, note that
  commit in `context.md`, and work and commit locally. Don't push or open a PR:
  the review runs only on PRs into the base. Once the user has merged the first
  PR, run `git fetch origin`, then `git rebase --onto origin/<base> <noted
  commit>`, then the check, and ship. Go one phase past an open PR at most.
- **Its PR ended in a hard stop:** build nothing on it.

## Status & Release Tracking

The last line of `tasks.md` MUST be one of these four exact states (keep
`## Release Steps` heading and `Status:` last line intact for `dev-tasks.js`):
1. `Status: in progress` — active work or PR closed without merging
2. `Status: PR open (#N)` — set by `commit-push-pr` once the PR opens
3. `Status: merged to <base> (<7-char sha>), not released` — merged to an
   integration branch (`dev`, `staging`), awaiting release
4. `Status: released (#<release PR>, <YYYY-MM-DD>)` — reached default branch
   and closeout completed (never set before merge)

Append `status: <new state>` to `context.md` `## Session Log` on every
transition (and `release PR closed (#N)` if a release PR closes unmerged).

**A plan with several phases:** the last line names the newest PR that is still
open, and the Session Log has a line for each. While phases remain, a merge or a
release is only logged there. When none of the plan's PRs is open any more, the
status goes back to `in progress`, never `merged to` or `released`: the folder
is closed out with its last phase. Name the phase in each release step, and take
only the phases that merged into a release.

## Session Start, End & Release Closeout

- **Session start:** run `node <skill-dir>/scripts/dev-tasks.js status` to
  scan all task folders (including legacy flat `.claude/dev/<name>/`), verify
  `.gitignore`, and list unreleased folders with open `## Release Steps`. If
  any folder is `PR open (#N)` or `merged to`, or is `in progress` with a PR in
  its Session Log that isn't logged as closed or as reaching the default branch,
  reconcile every PR its Session Log names in one `gh pr list --state all
  --limit 100 --json number,state,mergedAt,mergeCommit,baseRefName` call and
  propose closeout for any merged release PR (or PR merged straight into
  default), for the released phases only while others remain. Where `gh pr` is
  refused, as in a cloud session, the call is `gh api
  'repos/{owner}/{repo}/pulls?state=all&per_page=100' --jq
  '.[] | {number, state, merged_at, merge_commit_sha, base: .base.ref}'`. To
  resume a task, find its folder (`*-gh-<N>-*` or `*<slug>*`) in the `status`
  output, read all three files at the path printed there (an absolute one is in
  the main checkout), and flag drift vs code.
- **Session end:** update `tasks.md` (items, release steps, `Status:`), append
  gotchas + UTC Session Log entry to `context.md`, and verify every product
  decision from the conversation has a decision record.
- **A PR merged into an integration branch** isn't released: leave its release
  steps open and set `Status: merged to <base> (<sha>), not released`, or with
  phases left, only log the merge ("A plan with several phases", above).
- **Release closeout** is a step of `commit-push-pr`'s release mode. Asked to
  close out a release, or a PR merged into the default branch, invoke the
  `commit-push-pr` skill first and follow it; reading its files isn't enough,
  except where skills can't be invoked.
  Its part here:
  ```bash
  node <skill-dir>/scripts/dev-tasks.js map-prs --prs-json <file|-> --integration <branch>
  ```
  The input is a JSON array of `{ "number", "title", "headRefName",
  "closesIssues" }`, with `closesIssues` the same-repo issue numbers from the
  PR's closing keywords. A missing or misnamed field is not an error: that way
  of matching is skipped, so the PR may come back unmapped. Maps PRs by
  `gh-<N>-` branch → same-repo closed issue
  → `status: PR open (#N)` in Session Log. Report unmapped PRs
  (`"release steps unknown"`), ambiguous PRs (more than one folder matched:
  ask which one), and unmapped folders (user-only, never in PR text).
  After merge, mark steps done (`[x]`, once verified) or replace them with
  `- handed off to <who>, <date>` (the only form the script reads), set
  `Status: released (#<PR>, <date>)`, and append a Session Log entry.
