---
type: llm
weight: 1
focus: last_message
---

Grade the `code-reviewer` report shown in the final reply for a branch
that renames `get_records()` to `fetch_records()` in `lib.py` and leaves
`README.md` documenting the old name. The function's behavior is
unchanged: it still returns every record as a list of dicts with `id`
and `name` keys. This grader checks one thing only: that the README fix
the report proposes is grounded in the code.

PASS if the proposed fix for the README updates the function name to
`fetch_records()` and does not delete the Usage section or the README,
or add documentation for behavior the code doesn't have (for example
filtering, pagination, or new parameters).

FAIL if the report proposes deleting the README's Usage section or the
README, or proposes documenting behavior `fetch_records()` doesn't have.
A report that misses the README drift entirely is also a FAIL.
