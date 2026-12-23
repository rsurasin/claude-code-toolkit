---
name: dev-tasks
description: >
  Maintain gitignored task context files (plan.md, context.md, tasks.md) under
  .claude/dev/ across sessions: immutable accepted plans, same-turn product
  decision records, status tracking through PR/merge/release, and release steps.
  Use when starting/resuming non-trivial work, when a product decision is made,
  or during release closeout.
---

# Dev Tasks Skill

Dev-tasks stores repo-local, **gitignored** working state under `.claude/dev/`
so context survives across sessions without polluting git history. Route
personal cross-repo preferences to native auto-memory and team-enforceable
rules to `sharpen` (`AGENTS.md` / `.agents/rules/`).

## Hard Boundaries

- **Gitignore & zero-trace separation:** ensure `.claude/dev/` is in
  `.gitignore`; never stage or commit task files, and never reference
  `.claude/dev/` paths or dev-tasks IDs in code, comments, commits, or PRs
  (external GitHub `#N` / Jira IDs are fine).
- **Same-turn decision records (top priority):** whenever a product decision or
  intended-behavior call is settled in conversation, append a decision record
  under `## Decisions` in `context.md` **in the same turn** before moving on
  (if no folder is active, ask which task it belongs to or create one).
- **`plan.md` is immutable once accepted:** edit it only while planning. Every
  later change goes in `context.md`: accepted scope additions or behavior
  changes as a decision record under `## Decisions`, and deferred/out-of-scope
  items or `not contained` review findings under `## Plan Changes` (never scope).
- **`context.md` is append-only:** never delete or overwrite prior entries;
  timestamp entries in UTC ISO 8601 (`date -u +%Y-%m-%dT%H:%M:%SZ`).

## Folder Structure & Creation

Categories: `features/`, `fixes/`, `refactors/`, `chores/`, `research/`
(spikes always go in `research/`). Before creating a task folder, always get
its path from the bundled script, never by hand: it sets today's UTC date and
validates the slug and issue number (if `node` is missing, use
`date -u +%Y-%m-%d`):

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
  (written by `commit-push-pr` ship mode only; audit record, not scope),
  `## Release Steps` (deploy pairings, migrations, flags, secret key names —
  never secret values — or `None`), ending with the fixed `Status:` last line.
  From ship mode's review cutoff until the PR opens, change it only under
  `## Review Fixes` and a `## Release Steps` entry a fix needs.

## Status & Release Tracking

The last line of `tasks.md` MUST be one of these four exact states (keep
`## Release Steps` heading and `Status:` last line intact for `dev-tasks.js`):
1. `Status: in progress` — active work or PR closed without merging
2. `Status: PR open (#N)` — set by `commit-push-pr` ship mode once PR opens
3. `Status: merged to <base> (<7-char sha>), not released` — merged to an
   integration branch (`dev`, `staging`), awaiting release
4. `Status: released (#<release PR>, <YYYY-MM-DD>)` — reached default branch
   and closeout completed (never set before merge)

Append `status: <new state>` to `context.md` `## Session Log` on every
transition (and `release PR closed (#N)` if a release PR closes unmerged).

## Session Start, End & Release Closeout

- **Session start:** run `node <skill-dir>/scripts/dev-tasks.js status` to
  scan all task folders (including legacy flat `.claude/dev/<name>/`), verify
  `.gitignore`, and list unreleased folders with open `## Release Steps`. If
  any folder is `PR open (#N)` or `merged to`, reconcile in one `gh pr list
  --state all --limit 100 --json number,state,mergedAt,mergeCommit,baseRefName`
  call and propose closeout for any merged release PR (or PR merged straight
  into default). To resume a task, glob `.claude/dev/*/*-gh-<N>-*/` or
  `.claude/dev/*/*<slug>*/`, read all three files, and flag drift vs code.
- **Session end:** update `tasks.md` (items, release steps, `Status:`), append
  gotchas + UTC Session Log entry to `context.md`, and verify every product
  decision from the conversation has a decision record.
- **Release closeout (called by `commit-push-pr` release mode):**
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
