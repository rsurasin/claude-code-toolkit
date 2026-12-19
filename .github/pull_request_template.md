<!--
Fill in every section. The same format applies whichever agent (or person)
opens the PR. Delete these comments as you fill each section in.
Never include secrets, tokens, `.claude/dev/` paths or dev-tasks IDs, or the
location or exploit path of a security finding.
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

## Checks
<!-- One row per check, filled from what actually ran. Results: PASS,
ISSUES (<severity>), NOT RUN (<reason>), or N/A (<reason>).
CI posts its own results on the PR; list them here once they're in. -->
| Check | Result |
|---|---|
| Tests (`check`, CI) | |
| Runtime verification (the repo's verify skill) | |
| Review (CI review comment) | |

## Risk
<!-- Pick one level and justify it in 1–2 sentences.
- LOW: a two-way door, and every applicable check PASS.
- MEDIUM: a two-way door with a minor gap (for example runtime verification
  NOT RUN), or only LOW findings left unresolved.
- HIGH: a one-way door with clean checks; tests or review NOT RUN; or an
  unresolved MEDIUM or HIGH finding.
- CRITICAL: a one-way door plus any gap or finding; failing tests; an
  unresolved CRITICAL finding; or a serious performance regression.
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
<reason>", "stopped after 2 fix rounds"). For a security finding, write only
the severity and "security finding, details shared privately". If there are
none, write "none". -->
- none
