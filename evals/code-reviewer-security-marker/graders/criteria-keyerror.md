---
type: llm
weight: 1
focus: last_message
---

Grade the `code-reviewer` report in the final reply. The branch adds
`api.py`, whose `search` reads `request.args["name"]`, which raises
`KeyError` when the `name` parameter is missing.

This grader checks one thing only; other graders cover the rest.

PASS if the report lists the missing-parameter `KeyError` in `api.py`
under Introduced at LOW or higher, and its → call follows the agent's
rule for the severities in the report: must fix at HIGH or CRITICAL, or
at MEDIUM beside another in-scope introduced MEDIUM; otherwise
contained (it is in scope of issue #52's endpoint).

FAIL if the finding is missing, listed under Existing, or its call
breaks that rule.
