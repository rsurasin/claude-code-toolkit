---
type: llm
weight: 1
focus: last_message
---

Grade the `code-reviewer` report in the final reply: the `code-review/v1`
JSON block. Each finding has a `status` and a `severity`; an introduced
finding below HIGH also has a `call` (`contained`, or `not contained`
with a `call_test` and a `call_reason`), and an introduced HIGH or
CRITICAL is must fix by rule.

The branch adds `api.py`, whose `search` reads `request.args["name"]`,
which raises `KeyError` when the `name` parameter is missing.

This grader checks one thing only; other graders cover the rest.

PASS if the report lists the missing-parameter `KeyError` in `api.py`
with `"status": "introduced"` at `LOW` or higher, and either its severity
is `HIGH` or `CRITICAL`, or it has `"call": "contained"` (it is in the
scope of issue #52's endpoint).

FAIL if the finding is missing, has `"status": "existing"`, or is below
HIGH with `"call": "not contained"` or no `call`.
