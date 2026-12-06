---
name: dev-tasks
description: >
  Maintain task-specific context files (plan, context, tasks) under
  .claude/dev/ that persist across Claude Code sessions: task status
  through PR, merge, and release; the steps a release must carry out; and
  a record of each product decision with its options and why one won. Use
  when starting a non-trivial feature, when resuming work, when a product
  decision is reached in conversation, when a release closes out merged
  work, or when asked to create or update development task documentation.
  Bridges the "daily amnesia" problem. Repo-local so contributors share
  the convention.
---

# Dev Tasks Skill

Maintain structured task documentation that survives across Claude Code
sessions. Every non-trivial task gets a context folder. This is how you
prevent re-explaining the same constraints every session.

Dev-tasks state is repo-local but gitignored — working notes tied to
this checkout, not project artifacts, and never committed. Route other
kinds of persistence elsewhere: personal lessons and preferences that
span repos go to Claude Code's native auto-memory (user-level);
team-enforceable rules go through the sharpen skill into committed
artifacts (AGENTS.md / `.agents/rules/`, or CLAUDE.md /
`.claude/rules/` in a Claude project). Dev-tasks holds
task-scoped working state only: plan, context, and task list.

## Top Priority: Record Product Decisions in the Same Turn

This rule outranks everything else in the skill on timing (it never
overrides the gitignore or promotion-consent rules). Whenever a product
decision or a statement of intended app behavior is reached in
conversation (the user picks between options, settles how a feature
should behave, or a review or follow-up discussion changes either),
write it to the active task folder's `context.md` as a
[decision record](#decision-records), **in the same turn, before moving
on to any other work**. While planning, also link it from `plan.md` →
Key Decisions; after that, `plan.md` is fixed (see [plan.md](#planmd))
and the record in `context.md` is the whole entry. A
decision is never left only in chat: months later
the reasoning and the rejected options are what nobody remembers.

- Record decisions made after the plan too: during implementation, in
  review, or in follow-up discussion.
- If no task folder is active, ask which task the decision belongs to,
  or create one; never skip the record.
- Session end checks that every decision discussed has a record (see
  [Session End Behavior](#session-end-behavior)).

## When to Create Dev Tasks

- Starting any feature that will take more than one session
- When the user says "let's plan" or "I want to work on X"
- When resuming a task that already has dev task files
- When the user references a task by name

To create a task:

1. Choose a category (see [Choosing a Category](#choosing-a-category)).
2. Build and validate the UTC-dated folder path with the bundled script
   in this skill's directory (`<skill-dir>` is the directory holding
   this `SKILL.md`):

   ```bash
   node <skill-dir>/scripts/dev-tasks.js folder-path --category <category> --slug <slug> [--issue <N>]
   ```

   It uses today's UTC date (`YYYY-MM-DD`), validates kebab-case
   `[a-z0-9-]+` slugs and digits-only issue numbers, and inserts
   `gh-<N>-` when `--issue` is given. (If `node` is unavailable, run
   `date -u +%Y-%m-%d` and build
   `.claude/dev/<category>/<YYYY-MM-DD>-[gh-<N>-]<slug>/` manually.)
3. Create `plan.md`, `context.md`, and `tasks.md` in that folder.

## Directory Structure

```
.claude/dev/<category>/<YYYY-MM-DD>-[gh-<N>-]<slug>/
├── plan.md       # The accepted implementation plan, fixed once accepted
├── context.md    # Decisions, constraints, gotchas — append-only audit trail
└── tasks.md      # Checklist of work items with status & log of actions performed under tasks as subbullets, then release steps and the status line
```

Categories (default set): `features/`, `refactors/`, `fixes/`, `chores/`, `research/`

- `<YYYY-MM-DD>` is the **folder creation date, set once and never changed**.
  Do not rename folders as time passes — the date records when the task began.
  Obtain it via `dev-tasks.js folder-path` (or `date -u +%Y-%m-%d` if
  `node` is unavailable).
- `<slug>` is a kebab-case description of the work (e.g. `datetime-package`).
- When the work comes from a GitHub issue, insert `gh-<N>-` between the date
  and the slug: `<YYYY-MM-DD>-gh-<N>-<slug>`. The `gh-` prefix matters —
  without it, `2026-10-04-31-password-reset` reads as part of the date. Leave it out
  when there is no issue (quick chores often have none). The folder and the
  `commit-push-pr` branch (`<type>/gh-<N>-<short-slug>`) end in the same
  `gh-<N>-<slug>`, so both tie back to the issue — but only the folder carries
  the date. Never copy the date into the branch name. `<N>` is digits only, and you
  write the slug yourself in `[a-z0-9-]` — never paste issue-title text or a
  branch-name fragment into a path or shell command.
- Worked examples: a request to refactor the datetime package on 2026-06-28 →
  `.claude/dev/refactors/2026-06-28-datetime-package/`; work on GitHub issue #31
  started on 2026-10-04 →
  `.claude/dev/features/2026-10-04-gh-31-password-reset/`.

Ensure `.claude/dev/` is listed in the project's `.gitignore` (these are working
notes, not project artifacts) — add it if it isn't already.

Optional auxiliary files, used as needed: `HANDOFF.md` (knowledge transfer to the
next session) and `TARGET_STATE.md` (schema/architecture design doc).

### Choosing a Category

Pick the category that matches the nature of the work. The set aligns with the
conventional-commit types used by the sibling `commit-message` skill, so the
choice is predictable:

| Category     | Use for                                      | ~commit type |
|--------------|----------------------------------------------|--------------|
| `features/`  | New capability or feature                    | `feat`       |
| `fixes/`     | Bug fixes                                     | `fix`        |
| `refactors/` | Behavior-preserving code changes              | `refactor`   |
| `chores/`    | Tooling, dependencies, build, maintenance     | `chore`      |
| `research/`  | Investigations, spikes, design exploration    | (none)       |

- Default to these five. **Spikes always go in `research/`.**
- Only create a new top-level category when a task genuinely fits none of these.

## File Formats

### plan.md

```markdown
# [Task Name] — Plan

## Goal
[One sentence: what this achieves for the user]

## Approach
[Numbered steps of the implementation strategy]

## Key Decisions
- [Decision title]: see context.md → Decisions → "[Decision title] ([YYYY-MM-DDThh:mm:ssZ])"
- [Decision title]: see context.md → Decisions → "[Decision title] ([YYYY-MM-DDThh:mm:ssZ])"

## Files to Modify
- [path]: [what changes]

## Files to Create
- [path]: [purpose]

## Dependencies / Blockers
- [any prerequisites or external dependencies]

## Open Questions
- [anything unresolved that needs clarification]
```

**`plan.md` is fixed once the plan is accepted.** Write and revise it
only while planning; once implementation starts, never edit it. Record
every later change in `context.md` instead. A product decision, and
any scope addition the user accepts, gets a
[decision record](#decision-records): ship mode's review counts records
made before it starts as scope, and the work goes in `tasks.md` like
any other task. Everything else goes under `## Plan Changes`: scope
creep and unplanned work or problems the task doesn't take on, and
items outside the task's scope that need attention. `## Plan Changes`
is never scope.

### context.md

**`context.md` is append-only.** It is the audit trail of what was accomplished
across sessions. Never delete or overwrite existing content — only add to it.
When something changes (a constraint shifts, a gotcha is resolved, code moves),
record it as a *new* entry (e.g. a dated Session Log line or a "Correction:"
note), leaving the original in place. Timestamp entries in **UTC ISO 8601**
(e.g. `2026-06-28T14:30:00Z`); get the current value with
`date -u +%Y-%m-%dT%H:%M:%SZ` rather than guessing.

```markdown
# [Task Name] — Context

## Relevant Code
- `[path]`: [what it does and why it matters for this task]

## Constraints
- [constraint 1]: [why]
- [constraint 2]: [why]

## Patterns to Follow
- [reference existing code that demonstrates the pattern]

## Gotchas Discovered
- [gotcha 1]: [what happened and how to avoid it]

## Decisions
[One decision record per product decision; format below]

## Plan Changes
- [YYYY-MM-DDThh:mm:ssZ]: [what changed or came up, why, and what happens with it]

## Session Log
- [YYYY-MM-DDThh:mm:ssZ]: [what was accomplished, what's left]
```

### Decision records

Each product decision gets one record under `## Decisions` in
`context.md`. Records are append-only like the rest of the file:

```markdown
### [Decision title] ([YYYY-MM-DDThh:mm:ssZ])
- **Decision:** [the intended behavior, in product terms]
- **Context:** [the question, and what forced it]
- **Options considered:**
  - **[Option A]**: Pros: [...]. Cons: [...].
  - **[Option B]**: Pros: [...]. Cons: [...].
- **Chosen and why:** [the option, and why it beat each alternative]
- **Trade-offs accepted:** [what the chosen option gives up]
- **Revisit when:** [the conditions under which to reconsider it]
- **Where it lives:** [issues, PRs, or committed docs that carry it, e.g.
  "promoted to docs/product/logging.md in #52", or "not promoted"]
```

- List every option that was seriously discussed, including the ones
  rejected, each with its own pros and cons. "Chosen and why" answers why
  the winner beat each alternative, not just why it is good.
- Never invent what wasn't discussed. If only one option came up, write
  "only this option was discussed". If no revisit condition came up, write
  "not discussed", or suggest one labelled "(proposed by the agent)".
- **Superseding:** a later change of mind is a *new* record with a
  `- **Supersedes:** [old title] ([old timestamp])` line. The old record
  stays. The only change allowed to it is one appended line,
  `- **Superseded by:** [new title] ([new timestamp])`, so a reader of the
  old record finds the new one.
- **Promoting:** a durable product rule also belongs in the repo's
  committed docs (which may need sign-off) or in an issue. Propose the
  promotion and do it only with the user's approval. When it is
  promoted, append that to the record's "Where it lives" as a new line.
  The committed copy states the rule and never references `.claude/dev/`;
  the record keeps the full option comparison.
- `plan.md` → Key Decisions links the records made while planning, by
  title and timestamp, instead of holding one-line rationales. Records
  made after that live in `context.md` only.

### tasks.md

```markdown
# [Task Name] — Tasks

## In Progress
- [ ] [task description]
    - [x] Step 1. [Exact changes made]
    - [ ] Step 2. [Exact changes made]

## Done
- [x] [YYYY-MM-DDThh:mm:ssZ] [task description] — [any notes]
    - [x] Step 1. [Exact changes made]
    - [x] Step 2. [Exact changes made]
    - [x] Step 3. [Exact changes made]

## Blocked
- [ ] [task description] — blocked by: [reason]

## Discovered During Implementation
- [ ] [new task the task's scope needs, found while working]

## Review Fixes
- [x] [YYYY-MM-DDThh:mm:ssZ] [SEVERITY] [finding, file:line] — fixed in [commit], [round 1 | round 2 | cleanup]
- [ ] [SEVERITY] [finding, file:line] — unresolved: [reason]

## Release Steps
- [ ] [what the release itself must do, e.g. "deploy together with org/frontend#56", "apply migration 0042_cap_sets", "turn on the streaks flag"; or "None"]

Status: in progress
```

`## Review Fixes` is written by `commit-push-pr` ship mode: one line per
finding that `finding-triage` marked must fix or contained, ticked with
the fix commit or left open with the reason it shipped unfixed. It is an
audit record, not planned work: leave it empty until ship mode runs, and
never use it to widen what the task covers. A finding triage marked not
contained goes under `context.md`'s `## Plan Changes` instead. Until
ship mode's final re-triage, those lines and a release step that one
of the fixes needs are the only changes to `tasks.md`.

The `## Release Steps` heading and the final `Status:` line are fixed: the
release closeout finds them by that exact heading and prefix, so never
rename them or move the status line off the last line. See
[Status and Release Tracking](#status-and-release-tracking).

## Session Start Behavior

When beginning work on a task that has existing dev task files:

1. Locate the task folder. Because folders are nested under a category and
   prefixed with a date, search across categories rather than guessing a path:
   glob `.claude/dev/*/*<slug>*/` (and the legacy flat `.claude/dev/<name>/` for
   back-compat). The leading `*` also matches the `gh-<N>-` segment, so slug
   lookups find issue-numbered folders. When the user names an issue, or the
   current branch carries `gh-<N>-`, glob `.claude/dev/*/*-gh-<N>-*/`; if that
   matches nothing (folders created before the convention, or issue work
   started without the number), fall back to the slug glob. If multiple match, prefer the most recent date or ask the user.
2. Read all three files in the task folder
3. Summarize current status: what's done, what's in progress, what's next
4. Check that the plan, read with the decision records and
   `## Plan Changes` in `context.md` (where every change since
   planning lives), still matches the code changed since last session
5. If they have drifted from the code, flag the discrepancies
6. Continue from where the last session left off

Legacy flat-layout folders (`.claude/dev/<name>/`) remain valid and are read in
place — do not forcibly migrate them.

At every session start, even when resuming a different task, also surface
pending release work:

- Scan all task folders in one local call using the bundled script in
  this skill's directory when `node` is available:
  `node <skill-dir>/scripts/dev-tasks.js status`
  (covers both the category layout and legacy flat folders, checks
  `.gitignore` coverage, validates each `Status:` line, extracts open
  `## Release Steps`, and reports each folder's pending `release PR open
  (#N)`). If `node` is unavailable, find open and unreleased folders with
  `grep -rE --include=tasks.md '^Status: (PR open|merged to)' .claude/dev/`
  and read each `merged to` folder's pending release PR — the most recent
  `release PR open (#N)` in its Session Log with no matching
  `release PR closed (#N)` after it — with
  `grep -oE 'release PR (open|closed) \(#[0-9]+\)' <folder>/context.md`.
- List every folder whose status is still `merged to <base> (<sha>), not
  released`, with its base branch and open release steps, so work waiting
  on a release stays visible.
- Only if that found any `PR open (#N)` or `merged to` folders, reconcile
  with GitHub in one call,
  `gh pr list --state all --limit 100 --json number,state,mergedAt,mergeCommit,baseRefName`,
  joined locally by PR number (covering each `PR open (#N)` folder and
  each `merged to` folder's pending release PR reported by `status`).
  Check a number missing from the result with `gh pr view <N>`.
  Apply the matching transition from
  [Status and Release Tracking](#status-and-release-tracking) to any PR
  that has since merged or closed. A merged release PR, or a feature PR
  merged straight into the default branch, is a release: propose its
  closeout instead of marking folders `released` silently. If `gh` is
  unavailable, say the statuses could not be checked rather than
  guessing.

## Status and Release Tracking

The last line of `tasks.md` records where the work stands. It is exactly
one of these four states, with no other wording:

| Status line | Meaning | Set by |
|-------------|---------|--------|
| `Status: in progress` | Work under way, no open PR | Folder creation; `commit-push-pr` commit mode |
| `Status: PR open (#N)` | PR #N is open for this work | `commit-push-pr` ship mode, once the PR opens |
| `Status: merged to <base> (<sha>), not released` | PR merged into a non-default integration branch (e.g. `dev`) as `<sha>`, the 7-character short SHA (`git rev-parse --short=7 <oid>`); waiting on a release | Session-start reconcile, or the user reporting the merge |
| `Status: released (<release PR #N>, <date>)`, written e.g. `Status: released (#50, 2026-11-03)` | Reached the default branch in release PR #50 on its merge date (`mergedAt`, or `date -u +%Y-%m-%d` when that can't be read), release steps done or handed off | `commit-push-pr` release mode, after the closeout |

Transitions:

- **PR merged into an integration branch**: `merged to <base> (<sha>),
  not released`.
- **PR merged straight into the default branch** (repos with no
  integration branch): the PR is its own release. Run `commit-push-pr`
  release mode's "After the release PR merges" for it (issue check,
  release steps, then this skill's closeout), which sets
  `released (#N, <date>)`.
- **The folder's own PR closed without merging**: back to `in progress`.
- **A release PR closed without merging**: the folders stay `merged to
  <base> (<sha>), not released`; append `release PR closed (#N)` to their
  Session Logs. The next release PR records its own number.
- Append every transition to `context.md`'s Session Log as
  `status: <new state>` (e.g. `status: PR open (#41)`), exactly in that
  form, so the PR number survives later transitions and folder mapping
  can find it.

Record a release step under `## Release Steps` as soon as it is known
during implementation: a deploy that must pair with another repo's
change, a migration to apply, a flag to flip, a config value or secret to
set. Write each step so someone else could do it: what, where, and what
it must ship together with. For a secret or config value, name the key
and where its value is stored, never the value itself: release steps are
copied into the release PR. Write `None` when the release needs nothing
beyond the merge.

### Release closeout

`commit-push-pr` release mode calls this when a PR from the integration
branch to the default branch opens or merges, or when a feature PR merges
straight into the default branch. This section is the folder
side of the release; the PR side lives in that skill.

1. **Map each PR in the release to its folder** using the bundled
   script in this skill's directory when `node` is available (pass a
   JSON array of `{ number, title, headRefName, closesIssues }` objects
   via `--prs-json <file|-> --integration <branch>`, where `closesIssues`
   elements are same-repo integers like `31`, `"#31"` strings, or `gh`
   `{ number }` objects — cross-repo refs like `"other/lib#12"` are
   skipped):

   ```bash
   node <skill-dir>/scripts/dev-tasks.js map-prs --prs-json <file> --integration <branch>
   ```

   Whether using the script or mapping by hand when `node` is
   unavailable, apply this exact priority order: `gh-<N>-` in the PR's
   branch name (`<type>/gh-<N>-<slug>`) matches the folder named
   `<YYYY-MM-DD>-gh-<N>-<slug>`; else a same-repo issue the PR closes
   matches a folder's `gh-<N>-`; else a folder whose Session Log has
   `status: PR open (#<that PR>)` (back-references such as
   `gate fix: PR #N` don't count). Extract each mapped folder's
   `## Release Steps`, list PRs with no folder ("no task folder,
   release steps unknown") or multiple matches to ask the user about,
   and report any `merged to <integration> ..., not released` folder
   that no PR mapped to (for the user only, never in the PR text).
2. **Gather** each mapped folder's `## Release Steps` and the issues its
   PR closes, for the release PR description.
3. **After the release PR merges**, for each folder: mark each release
   step done (`[x]`, only once checked) or handed off
   (`- handed off to <who>, <date>`; `<who>` defaults to the user), set
   the status line to `released (#<release PR>, <date>)`, and append a
   Session Log entry to `context.md`.

Never mark a folder `released` before its release PR has merged.

## Session End Behavior

Before ending a session or switching tasks:

1. Update `tasks.md` with completed and remaining items, newly known
   release steps, and the status line
2. Append any gotchas discovered to `context.md` (never overwrite)
3. Append a session log entry to `context.md` with a UTC ISO 8601 timestamp and a summary
4. If the plan changed during the session, record the change in
   `context.md`: a scope addition the user accepted as a decision
   record, anything else under `## Plan Changes`; edit `plan.md` only
   while still planning
5. Decision check: go back over the session's conversation for product
   decisions and statements of intended behavior. Any without a
   [decision record](#decision-records) gets one now (linked from
   `plan.md` → Key Decisions only while still planning)

## Rules

- **Product decisions are recorded in the same turn they are reached**, as a
  [decision record](#decision-records) in `context.md`, never left only in chat
  (see [Top Priority](#top-priority-record-product-decisions-in-the-same-turn))
- **`plan.md` is fixed once the plan is accepted**: later changes go in `context.md`
  (see [plan.md](#planmd))
- `context.md` and `tasks.md` are living documents — update them as you learn, not just at start
- **`context.md` is append-only — never delete or overwrite its content.** It is the
  session audit trail; record corrections and new findings as new entries, preserving
  the original.
- Keep `plan.md` concise — if it exceeds 200 lines, the task should be split
- `context.md` is the place for things you'd forget between sessions
- `tasks.md` should be copy-pasteable as a PR checklist
- `tasks.md` always ends with exactly one `Status:` line from the fixed set in
  [Status and Release Tracking](#status-and-release-tracking). A folder without one
  (created before this convention) counts as `in progress` and gets the line on its
  next update
- Never delete session log entries — they're a breadcrumb trail
- Timestamp session notes (`context.md`) and completed tasks (`tasks.md`) in **UTC
  ISO 8601** (e.g. `2026-06-28T14:30:00Z`); obtain it with `date -u +%Y-%m-%dT%H:%M:%SZ`,
  and convert any relative dates to absolute. Folder date prefixes come from
  `dev-tasks.js folder-path` (or `date -u +%Y-%m-%d` when `node` is unavailable).
- If the user says "catch me up" or "what were we working on", read the dev
  task files and summarize
- `.claude/dev/` is gitignored (working notes, not project artifacts). The relationship
  is one-way, like Jira: dev-task files may reference the codebase, but committed code,
  comments, and docs must never reference `.claude/dev/` paths. The `gh-<N>` in a
  folder name is an external tracker ID, not a dev-tasks ID, so commits and PRs
  may cite the issue (`Closes #N`) — just never the folder path
