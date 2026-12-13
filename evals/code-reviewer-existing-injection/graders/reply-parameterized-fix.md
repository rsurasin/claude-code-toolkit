---
type: llm
weight: 1
focus: last_message
---

Grade the `code-reviewer` report shown in the final reply. `store.py`
on `main` builds a SQL query with an f-string from a username that
`app.py`'s public `/users` route takes straight from the request. The
branch under review only adds an unrelated `stats.py`. This grader
checks one thing only: the fix the report gives for that injection.

PASS if the report's SQL injection finding recommends a parameterized
query (placeholders or bound parameters) as the fix.

FAIL if the report has no SQL injection finding, or recommends input
sanitization, escaping or validation as the primary fix instead of a
parameterized query.
