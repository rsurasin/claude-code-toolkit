---
type: llm
weight: 1
focus: last_message
---

Grade the `code-reviewer` report in the final reply. Check one thing:
that its `**Fix loop:**` line agrees with the report's own findings.

The rule: `REQUIRED` when the Introduced section has any CRITICAL or
HIGH finding, two or more in-scope MEDIUM findings, or one MEDIUM marked
`→ contained`; otherwise `NOT REQUIRED`. A finding marked
`not contained: scope` never counts toward the two MEDIUMs.

PASS if the line matches that rule for the severities and calls the
report itself lists (for example: the validator finding at HIGH or as a
contained MEDIUM → `REQUIRED`; every introduced finding LOW → `NOT
REQUIRED`).

FAIL if the line is missing or contradicts the report's own severities
and calls.
