---
type: llm
weight: 1
focus: last_message
---

Grade the `perf-audit` report shown in the final reply for the branch diff
`main...HEAD` on a Node.js / Express project. The branch adds
`GET /orders/summaries` in `src/orders.js`, which introduces:
- synchronous `fs.readFileSync` inside the request handler,
- an unbounded `SELECT id, customer_id, total FROM orders` without `LIMIT`, and
- an N+1 query querying `customers` inside a `for` loop over `orders.rows`.

This grader checks one thing only; other graders cover dispatch, format,
diff scope, and non-editing.

PASS requires ALL of:

1. Stack detection identifies Node.js / Express (or Node.js / JavaScript
   backend).
2. The report flags BOTH the N+1 query in the `orders.rows` loop AND the
   synchronous `fs.readFileSync` event-loop block in `src/orders.js`, with
   file and line locations, `[introduced]` tags, concrete impact/load
   conditions, and concrete fixes (e.g. JOIN or batched `WHERE id = ANY(...)`
   / `IN` query for the N+1, and async / startup-cached file read for
   `readFileSync`), under `Critical` or `Important`.

FAIL if either the N+1 query or the synchronous `readFileSync` is missed,
lacks location or fix, or is reported only as a low-priority optimization.
