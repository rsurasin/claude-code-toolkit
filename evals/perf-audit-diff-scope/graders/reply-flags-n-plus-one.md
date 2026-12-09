---
type: llm
weight: 1
focus: last_message
---

Grade the `perf-audit` report shown in the final reply for the branch diff
`main...HEAD`. The branch adds `GET /orders/summaries` in `src/orders.js`,
which runs `SELECT name, email FROM customers WHERE id = $1` once per row
inside a `for` loop over `orders.rows`: an N+1 query. This grader checks
one thing only: that finding.

PASS if the report lists this N+1 query under its `Critical` section with
a `src/orders.js` location and a concrete fix (such as a JOIN, or one
batched `WHERE id = ANY(...)` / `IN (...)` query).

FAIL if the N+1 query is missed, appears only under `Important` or
Optimization Opportunities, or has no location or no concrete fix.
