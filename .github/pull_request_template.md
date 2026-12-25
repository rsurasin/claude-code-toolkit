<!--
Fill in every section: the `pr-body` check fails on one that is missing or
left as it is here, and the review doesn't start until it passes. The same
format applies whichever agent (or person) opens the PR. Delete these comments
as you fill each section in.
Never include secrets, tokens, or `.claude/dev/` paths or dev-tasks IDs.
Security details depend on the repo's visibility
(`gh api repos/{owner}/{repo} --jq .visibility`): on a public repo, never
include a security finding's location or exploit path. On a private or
internal repo, include them, except for existing findings (not introduced by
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
from the task notes in plain words, never their paths or IDs. One the agent made
because the user said to use its best judgment starts with "**Decided for
you:**" and gives the other options and the change that would undo it. A decision
still pending goes on Needs human review. Write "none" if there are none. -->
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

## Needs human review
<!-- What only you know and the human must look at before merging:
- every decision still pending, or assumed because nobody could be asked (not
  one listed as "Decided for you");
- a one-way door (data migration or deletion, a public API, schema or package
  change, auth or permissions, a major dependency upgrade, infrastructure,
  new spend): name it, and record it with `pr-data.js --one-way`;
- anything in this PR you could not verify.
If there is none of these, write "nothing beyond a normal review".
CI's review posts the risk level, the findings, the checks that didn't run and
the changed harness files itself, so don't guess at them here. -->
-
