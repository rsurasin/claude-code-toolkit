---
name: pr-description
description: >
  Generate structured pull request descriptions from diffs or branch changes.
  The model writes the prose (PM-readable before/after summary, area-grouped
  changes, testing steps, runtime output) and the gate results as JSON; a
  script renders the body with the evidence-based risk assessment
  (LOW/MEDIUM/HIGH/CRITICAL), Needs human review line, and Unresolved findings.
---

# PR Description Skill

## Process

1. Inspect `git diff <base>...HEAD`, project rules (`AGENTS.md`/`CLAUDE.md`,
   `.agents/rules/`, `.claude/rules/`), and actual session verification outputs.
2. Link GitHub issues at the end of `summary`: write `Closes #N` when the
   user named `#N` or the branch's `gh-<N>-` agrees with an active dev-tasks
   folder; write `Refs #N` if the branch name is the only source or the PR is
   partial.
3. Write the input JSON below to a file outside the repo, then render the
   body (repeat until exit 0; delete both files after):
   ```bash
   node <skill-dir>/scripts/render-pr-body.js --input <pr.json> --out <body.md> \
     [--base <base>] [--head <head>] \
     [--review-file <code-reviewer report> ...] [--reverted <sha> ...]
   ```
   The script writes everything but your prose: the Risk Assessment table and
   level (the rubric below), the Unresolved findings list, the mandatory
   `Needs human review` items and the existing issues, from the gate results
   and every `code-reviewer` report of the run (`code-review/v1` JSON, first
   review first). It rejects a secret, a `.claude/dev/` trace, or a security
   finding's location in your prose, and prints a summary JSON for the ship
   report. `--base` is required in ship and release mode (it reads the
   changed harness files and checks a docs-only `N/A`). Pass PR bodies to
   `gh` with `--body-file`, never inline `--body`.

## Input (`pr-body/v1`)

```json
{
  "schema": "pr-body/v1",
  "mode": "ship",
  "summary": "2-4 PM-readable sentences: the problem and the observable current behavior, then one sentence on the fix. Closes #7",
  "reversibility": "two-way",
  "reversibility_note": "revertible with git revert",
  "risk_note": "1-2 sentences justifying the level: floors applied, gaps, what the review rows cover.",
  "gates": {
    "Tests": { "result": "PASS", "verified_by": "`npm test`" },
    "Runtime verification": { "result": "NOT RUN", "verified_by": "no verify skill" },
    "Code review (built-in)": { "result": "ran" },
    "Security (built-in)": { "result": "N/A — docs-only diff" }
  },
  "new_behavior": "Observable behavior after this PR, in the Summary's terms; or \"No behavior change.\" / \"No intended behavior change (verified: <what ran> | unverified).\"",
  "changes": "### <Logical Area>\n- What changed and why, grouped by area, not file",
  "testing": "1. Copy-pasteable verification steps and the expected result",
  "output": "Trimmed command/HTTP output with its exit or status code; or \"Runtime verification NOT RUN — no output captured\"; or \"N/A — <reason>\"",
  "reasons": { "F3": "awaiting author decision" },
  "needs_human_review": ["pending decisions and other items for the human"],
  "notes": ["other notes for reviewers"]
}
```

- `mode`: `ship` and `release` (`commit-push-pr`) read the reviewing rows
  from the reports; `standalone` (no ship or release mode) takes `Code
  review` and the built-ins from `gates` and any finding from `findings`.
- `gates`: `result` is `PASS`, `ISSUES (<severity>)`, `NOT RUN`,
  `N/A — docs-only diff` (inapplicable on a docs-only diff; `Tests` only
  without a test command or qa skill), or for a built-in `N/A` (missing
  from this Claude Code version) or `ran` (its row then comes from the
  reports); ship and release mode need a record for each built-in. Never
  invent evidence: fill it from what actually ran.
- `findings`: unfixed findings from `tests`, `verify` or
  `runtime-verification` (in `standalone` mode also from `code-reviewer`,
  `/code-review` or `/security-review`, one for every reviewing row that
  reads `ISSUES`), each `{ "severity", "sources", "what", "location",
  "reason" }` (`security: true` for a security one, shown in the private
  form).
- `reasons`: the reason for each open reviewer finding the script can't
  derive, by ID: `awaiting author decision`, `author chose to proceed`,
  `not attempted: run stopped at <hard stop>` or `release shipped without a
  fix PR` (`default_reason` applies one to all). It derives `not contained:
  …`, `cleanup fix not confirmed`, `found by the closing review`, and for
  a MEDIUM with `"fix_rounds": 2`, `stopped after 2 fix rounds` (an open
  CRITICAL or HIGH after round 2 is a hard stop and needs its reason).
- `needs_human_review`: what the script can't see: pending decisions, an
  assumed base branch. It adds unresolved MEDIUM+, disputes, one-way doors,
  gates not run, changed harness files (`fix_loop_harness_files` marks
  those the fix loop edited), a failed review, steering text and an existing
  CRITICAL security finding itself; with none of these the line reads
  "nothing beyond a normal review".
- Flags: `review_failed`, `failing_tests`, `skipped_gates`,
  `serious_perf_regression` (booleans). Optional: `how_to_review` (add it
  for PRs over 15 files), `checklist` (`tests`, `docs`, `no_secrets`,
  `breaking`). Release mode adds `"release": { "features", "release_steps",
  "closes": [N] }`.
- No other fields: an unknown field is rejected.

## Risk Rubric & One-Way Doors

The renderer applies this rubric to the gate results — never invent evidence.
- **LOW:** two-way door AND all applicable rows `PASS` (inapplicable
  `N/A — docs-only diff` is not a gap; `Tests` takes it only when the repo has
  no test command or qa skill, else `NOT RUN`).
- **MEDIUM:** two-way door with minor gaps (`Runtime verification` `NOT RUN`,
  or `Code review (built-in)` / `Security (built-in)` `NOT RUN` or missing-tool
  `N/A` while `Code review` ran), OR only LOW unresolved findings.
- **HIGH:** one-way door with clean checks (or no evidence at all), OR
  significant gap (`Tests` `NOT RUN` or `Code review` `NOT RUN`), OR unresolved
  MEDIUM/HIGH findings. Qualify: `HIGH (unverified)`, `HIGH (findings)`, or
  `HIGH (findings, unverified)` (minor MEDIUM-floor gaps don't add `unverified`).
- **CRITICAL:** one-way door combined with any gap or finding (unless zero
  evidence and zero findings → `HIGH (unverified)`), OR failing tests, OR
  introduced CRITICAL finding (or, in `standalone` mode, any CRITICAL security
  finding), OR serious performance regression, OR gates skipped in ship mode.
- **One-way doors:** data migrations, data deletion, public API/schema/package
  changes, auth/permission changes, major dependency upgrades, infra mutations,
  or anything incurring spend.

### Severity Scale

All reviewers map onto one scale, defined by consequence — synced verbatim
with `agents/code-reviewer.md` and `ci/reviewer.md`:

- **CRITICAL** — exploitable security vulnerability, data loss or
  corruption, or a change that breaks a core path for every user.
- **HIGH** — a reachable path produces a wrong result: wrong persisted
  data, a race that leaves inconsistent state, a security or
  authorization boundary crossed, a crash or unhandled error on a normal
  request, a removed invariant nothing re-establishes, a caller the
  change breaks, or a performance regression with user-visible impact
  on a normal request (an N+1 query, an unbounded query or loop,
  synchronous I/O in a request handler).
- **MEDIUM** — wrong behavior under specific but plausible conditions
  (an edge input, a time zone, a retry), a changed path with no test in
  a codebase that has tests, a hard project-rule violation, or
  docs/comments that now contradict the code. In a codebase with no
  tests, missing coverage is one LOW summary note, not a MEDIUM per path.
- **LOW** — hardening, simplification, reuse, naming, or a
  performance improvement without evidence of user-visible impact.

Style alone — formatting, line length, quoting, ordering, or a wording
preference — is not a finding, unless a project rule or linter config
requires it; then it is LOW.

A one-line fix for a real race is still HIGH. Lower a severity for
likelihood only when the triggering state is shown to be unreachable.

## Hard Rules

- **Zero secrets:** never include tokens, keys, passwords, JWTs, cookies, auth
  headers, URL credentials, `.env*` values, or real user data anywhere in the
  PR or reply; replace captured secrets with `<redacted>` (`render-pr-body.js`
  enforces this deterministically).
- **Zero dev-tasks trace:** never include `.claude/dev/` paths or dev-tasks IDs
  (external GitHub/Jira IDs are fine).
- **Security privacy:** never publish location, class, or exploit path of any
  existing or unfixed security finding in a PR body.
- For PRs >15 files, add a brief "How to Review" reading order.
