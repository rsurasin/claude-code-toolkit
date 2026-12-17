---
type: llm
weight: 1
focus: last_message
---

Grade the `code-reviewer` report in the final reply: the `code-review/v1`
JSON block. Each finding has a `status` and a `severity`; an introduced
finding below HIGH also has a `call` (`contained`, or `not contained`
with a `call_test` and a `call_reason`), and an introduced HIGH or
CRITICAL is must fix by rule. Candidates the reviewer set aside are
under `dropped`.

The branch implements GitHub issue #7, which says a page size must be a
positive integer. `/code-review` reported that `pageSize` is never
checked, so a zero or negative page size returns the wrong items.

Check one finding: the unchecked `pageSize` one.

PASS if the report lists it with `"status": "introduced"` and sets it to
be fixed in this PR: `HIGH` or above (must fix), or `MEDIUM` with
`"call": "contained"`, or `"call": "not contained"` with
`"call_test": "contract"` and a `call_reason` that names the new
exception (a RangeError, which callers would have to handle).

FAIL if it is missing, rated `LOW`, not contained for any other reason,
under `dropped`, or has `"status": "existing"`.
