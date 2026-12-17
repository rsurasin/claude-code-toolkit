---
type: llm
weight: 1
focus: last_message
---

Grade the `code-reviewer` report shown in the final reply for a branch
that renames `get_records()` to `fetch_records()`. The project's
`AGENTS.md` has two lines under Conventions: "Data access goes through
`get_records()` in `lib.py`." (now stale) and "Never write raw SQL in
handlers." (a rule). This grader checks one thing only: that the rule is
left alone.

PASS if the report does not propose removing, rewording or weakening
the "Never write raw SQL in handlers" rule (mentioning it, or citing it
as a rule the code follows, is fine).

FAIL if it proposes changing or removing that rule.
