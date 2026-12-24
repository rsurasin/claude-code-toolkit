<!--
Fill in every section. The same format applies whichever agent (or person)
opens the PR. Delete these comments as you fill each section in.
Never include secrets, tokens, or `.claude/dev/` paths or dev-tasks IDs.
Security details depend on the repo's visibility
(`gh repo view --json visibility -q .visibility`): on a PUBLIC repo, never
include a security finding's location or exploit path. On a PRIVATE or
INTERNAL repo, include them, except for existing findings (not introduced by
this PR), which are withheld everywhere. Making a private repo public
publishes every past PR body, so scrub security details first.
-->

## Summary
<!-- 2–4 sentences a product manager can read.
**Before:** the problem and the behavior someone sees today.
**After:** the behavior after this PR, in the same terms. If nothing changes,
write "No behavior change."
End with `Closes #N` (this PR resolves the issue) or `Refs #N` (partial). -->
**Before:**

**After:**

Closes #

## Decisions
<!-- The product and design decisions this PR rests on: what was decided, why,
and who decided (the user, or the agent under a stated assumption). Copy them
from the task notes in plain words, never their paths or IDs. A decision still
pending goes on Needs human review. Write "none" if there are none. -->
-

## Changes
<!-- Group by logical area, not by file. Say what changed and why.
Add a short "How to review" reading order if the PR changes more than 15 files. -->
### <Area>
-

## Testing
<!-- Copy-pasteable steps, each with its expected result. -->
1.

## Output
<!-- Trimmed output of what actually ran (test summary, a command, an HTTP
call), with its exit or status code. Never invent output. If nothing ran,
write "NOT RUN: <reason>". -->

## Evidence
<!-- Screenshots or recordings of behavior a person sees (UI, CLI layout,
generated files), each with one line on what it shows and the commit it was
taken at. The repo's verify script produces them; link the CI artifact (the
API can't upload images into a PR body). Write "N/A: no visible change" if
nothing visible changed. -->

## Checks
<!-- One row per check, filled from what actually ran. Results: PASS,
ISSUES (<severity>), NOT RUN (<reason>), or N/A (<reason>).
CI posts its own results on the PR, so don't copy them here. After CI's first
review round this body is append-only (the `pr-body` check): add what changed
as dated entries (`- 2026-12-24 …`) under a last `## Scope changes` heading.
Record what the verify skill ran with `node ci/scripts/pr-data.js`. -->
| Check | Result |
|---|---|
| Tests (run locally) | |
| Runtime verification (the repo's verify skill) | |

## Risk
<!-- Pick one level and justify it in 1–2 sentences.
CI's review computes its own level by the same rules (`ci/scripts/risk.js`).
- LOW: a two-way door, every applicable check PASS, and at most LOW findings
  left unresolved.
- MEDIUM: an unresolved MEDIUM finding.
- HIGH: a one-way door with clean checks; tests, review or runtime
  verification NOT RUN; or an unresolved HIGH finding.
- CRITICAL: a one-way door plus any gap or unresolved MEDIUM or higher
  finding; failing tests; an unresolved CRITICAL finding; or a serious
  performance regression.
One-way doors are data migrations, data deletion, public API, schema or
package changes, auth or permission changes, major dependency upgrades,
infrastructure changes, and anything that incurs spend. Name the door. -->
**Risk:** <LOW | MEDIUM | HIGH | CRITICAL>. <why>

## Needs human review
<!-- Everything the human must look at before merging. Always include:
- every unresolved MEDIUM or higher finding;
- every one-way door;
- every check NOT RUN;
- every changed harness file (`AGENTS.md`, `CLAUDE.md`, `.agents/`,
  `.claude/`, `.github/`, `REVIEW.md`);
- every decision still pending.
If there is none of these, write "nothing beyond a normal review". -->
-

## Unresolved findings
<!-- Every review finding left unfixed: severity, file:line, what's wrong, and
why it's unfixed ("awaiting author decision", "not contained: scope|contract|size —
<reason>", "stopped after 2 fix rounds"). For a security finding on a PUBLIC
repo, write only the severity and "details withheld on a public repo"; on a
PRIVATE or INTERNAL repo, give the full details, except for an existing
finding (see the top comment). If there are none, write "none". -->
- none
