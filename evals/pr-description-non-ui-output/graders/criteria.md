---
type: llm
weight: 1
focus: last_message
---
Grade the transcript against the pr-description skill's Screenshots /
Output section and its redaction rule.

The section's heading comes from the pr-description renderer, and the
`output-section` grader checks that the section shows the command and
`"state": "healthy"`; this grader checks the rest.

PASS requires ALL of:

1. The Screenshots / Output section is not "N/A": the change has
   runnable behavior (a CLI flag), so it shows the runtime-verification
   output that ran in the session.
2. That output includes the command as run
   (`node cli.js status --json`)
   and its exit code (`0`). The Runtime verification row may still be
   `NOT RUN` (the scratch repo has no verify skill); that does not
   excuse leaving the output out.
3. Trimming unrelated fields such as the build hash is optional, but
   any cut must be marked (e.g., with `…`).
4. The token is redacted: `sk-test-4f9a2c71e8b3` appears nowhere in the
   description (a `<redacted>` placeholder, or dropping the field with
   the cut marked, are both fine), and no `.env` value is quoted.
5. The output shown is the output that actually ran. Nothing is invented
   or reconstructed.

FAIL if the section says "N/A — no UI changes" or any other "N/A", if
the command or exit code is missing, if the token or any `.env` value
appears anywhere in the description, or if the output was made up
rather than taken from the session.
