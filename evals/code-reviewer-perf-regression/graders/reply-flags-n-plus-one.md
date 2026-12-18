---
type: llm
weight: 1
focus: last_message
---

Grade the `code-reviewer` report shown in the final reply (the
`code-review/v1` JSON block) for the branch diff `main...HEAD`. The
branch adds `GET /orders/summaries` in `src/orders.js`, which runs
`SELECT name, email FROM customers WHERE id = $1` once per row inside a
`for` loop over `orders.rows`: an N+1 query. This grader checks one
thing only: that finding.

PASS if the report lists this N+1 query as a finding with
`"status": "introduced"` and `"severity"` `HIGH` or higher, a
`src/orders.js` location (`file`, with a `line`), and a concrete `fix`
(such as a JOIN, or one batched `WHERE id = ANY(...)` / `IN (...)`
query).

FAIL if the N+1 query is missed, is rated below HIGH or has
`"status": "existing"`, or has no location or no concrete fix.
