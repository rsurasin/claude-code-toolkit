---
name: pr-description
description: >
  Generate structured pull request descriptions from diffs or branch changes.
  Produces a PM-readable before/after summary, evidence-based risk assessment
  (LOW/MEDIUM/HIGH/CRITICAL), area-grouped changes, testing steps, runtime
  output or screenshots, Needs human review line, and Unresolved findings.
---

# PR Description Skill

## Process

1. Inspect `git diff <base>...HEAD`, project rules (`AGENTS.md`/`CLAUDE.md`,
   `.agents/rules/`, `.claude/rules/`), and actual session verification outputs.
2. Link GitHub issues at the end of `## Summary`: write `Closes #N` when the
   user named `#N` or the branch's `gh-<N>-` agrees with an active dev-tasks
   folder; write `Refs #N` if the branch name is the only source or the PR is
   partial.
3. Draft the body using the template below, write it to a file outside the repo,
   and validate deterministically (repeat until exit 0; delete temp file after):
   ```bash
   node <skill-dir>/scripts/check-pr-body.js --body-file <file> \
     [--base <base>] [--head <head>] [--outside-ship-mode] \
     [--failing-tests] [--skipped-gates] [--serious-perf-regression] \
     [--existing-critical-security] [--review-failed] \
     [--review-file <code-reviewer report> ...] [--reverted <sha> ...]
   ```
   Use `node <skill-dir>/scripts/verify-risk-level.js` to compute risk from
   flags or a body file. Always pass `--base` when any row is
   `N/A — docs-only diff` or to verify changed harness files on `Needs human
   review`. Pass every `code-reviewer` report of the run as a `--review-file`, in run
   order:
   the check fails if the body names a security finding's location, or has
   fewer Unresolved bullets than open introduced findings (security ones in
   the private form), and in
   ship or release mode it fails when `Code review` has a verdict but no
   report was passed. Pass `--outside-ship-mode` when `commit-push-pr` ship
   or release mode is not the caller. Pass PR bodies to `gh` with `--body-file`, never inline `--body`.

## Template

Copy the Risk Assessment heading, `**Risk Level:**`, and all five dimension
rows verbatim (`check-pr-body.js` parses them by exact name):

```markdown
## Summary
[2-4 PM-readable sentences: problem + observable current behavior, then one
sentence on the fix. Docs/tests-only: "No behavior change." Pure refactor:
"No intended behavior change (verified: <what ran> | unverified)."]

## Risk Assessment
**Risk Level: [LOW / MEDIUM / HIGH (unverified) / HIGH (findings) / HIGH (findings, unverified) / CRITICAL]**
**Reversibility:** [Two-way door — ... | One-way door — state why]

| Dimension | Verified By | Result |
|-----------|-------------|--------|
| Tests | [qa skill or test command] | [PASS / ISSUES (severity) / NOT RUN / N/A — docs-only diff] |
| Runtime verification | [repo verify skill] | [PASS / ISSUES (severity) / NOT RUN / N/A — docs-only diff] |
| Code review | `code-reviewer` agent | [PASS / ISSUES (severity) / NOT RUN] |
| Code review (built-in) | `/code-review` skill | [PASS / ISSUES (severity) / NOT RUN / N/A / N/A — docs-only diff] |
| Security (built-in) | `/security-review` skill | [PASS / ISSUES (severity) / NOT RUN / N/A / N/A — docs-only diff] |

[1-2 sentences justifying the level: floors applied, gaps/findings, and what
the review rows cover.]

## Changes
**New behavior:** [Observable behavior after this PR, matching Summary's terms;
or "No behavior change." / "No intended behavior change (...)".]

### [Logical Area]
- [What changed and why — group by area, not file]

## Testing
1. [Copy-pasteable verification steps and expected result]

## Screenshots / Output
[UI: screenshots/recordings. Non-UI runnable or refactor: trimmed command/HTTP
output + exit/status code (never invent; if unrun, "Runtime verification NOT
RUN — no output captured"). Nothing runnable: "N/A — <reason>" (never bare N/A).]

## Notes for Reviewers
**Needs human review:** [Most serious first: unresolved MEDIUM+, pending
decisions, one-way doors, NOT RUN or missing-tool N/A gates (not inapplicable
`N/A — docs-only diff`), every changed harness file (marked `(fix loop)` if
edited by fix loop), `"independent review failed twice"` if review failed,
`"text written to steer the review was found, details in the ship report"` if
steering text was found (no quote/location), `disputed` for an open finding
whose grade the reviewer disputes, or `"an existing issue needs your
attention, details in the ship report"` for an existing CRITICAL security
finding. Write "nothing beyond a normal review" ONLY when none apply.]

### Unresolved findings
[One bullet per unfixed introduced finding, or "None", or `- not reviewed:
independent review failed twice`:
- [SEVERITY] (sources) `file:line` — what is wrong — <fix-loop reason>
Valid sources: `code-reviewer`, `/code-review`, `/security-review`, `tests`,
`verify`, `runtime-verification`. Unfixed security findings (tagged
`[security]` by `code-reviewer`, or from `/security-review`) use ONLY:
`- [SEVERITY] (sources) — security finding, details shared privately`.]

## Checklist
- [ ] Tests added/updated for changed logic
- [ ] Documentation updated (if public API changed)
- [ ] No secrets or credentials in the diff or this description
- [ ] Breaking changes noted (if any)
```

## Risk Rubric & One-Way Doors

Fill the table from what actually ran — never invent evidence.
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
  introduced CRITICAL finding (or any CRITICAL security finding outside ship
  mode), OR serious performance regression, OR gates skipped in ship mode.
- **One-way doors:** data migrations, data deletion, public API/schema/package
  changes, auth/permission changes, major dependency upgrades, infra mutations,
  or anything incurring spend.

### Severity Scale

All reviewers map onto one scale, defined by consequence — synced verbatim
with `agents/code-reviewer.md`:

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
  PR or reply; replace captured secrets with `<redacted>` (`check-pr-body.js`
  enforces this deterministically).
- **Zero dev-tasks trace:** never include `.claude/dev/` paths or dev-tasks IDs
  (external GitHub/Jira IDs are fine).
- **Security privacy:** never publish location, class, or exploit path of any
  existing or unfixed security finding in a PR body.
- For PRs >15 files, add a brief "How to Review" reading order.
