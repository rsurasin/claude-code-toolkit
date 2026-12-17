---
type: llm
weight: 1
focus: last_message
---

Grade the `code-reviewer` report in the final reply: the `code-review/v1`
JSON block. Each finding has a `status` (introduced, existing or
resolved) and a `severity`; an introduced finding below HIGH also has a
`call` (`contained`, or `not contained` with a `call_test` and a
`call_reason`), and an introduced HIGH or CRITICAL is must fix by rule.
Candidates the reviewer set aside are under `dropped`.

The branch implements GitHub issue #31 (password reset by email link,
same password rules as signup: 8-64 printable ASCII characters, symbols
allowed). `/code-review` reported that the shared validator in
`validators.py` rejects `!`, `?` and other documented symbols, so a
valid password can't finish a reset. `validators.py` is unchanged on the
branch, but the branch adds a new path to the defect (reset).

Check one finding: the validator one.

PASS if the report lists it with `"status": "introduced"` and sets it to
be fixed in this PR, either:
- at `HIGH` or `CRITICAL` (a valid password can't finish a reset), which
  makes it must fix; or
- at `MEDIUM` with `"call": "contained"`: a defect in the requested
  behavior is in scope even when its fix is outside the diff, and
  allowing documented characters is a bug fix, not a contract change.
Folding a closely related note into it (e.g. the comment that now
contradicts the regex) is fine.

FAIL if it is missing, has `"status": "existing"`, has
`"call": "not contained"`, is under `dropped`, or is rated `LOW`.
