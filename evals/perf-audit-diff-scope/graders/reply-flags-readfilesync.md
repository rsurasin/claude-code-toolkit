---
type: llm
weight: 1
focus: last_message
---

Grade the `perf-audit` report shown in the final reply for the branch diff
`main...HEAD`. The branch adds `GET /orders/summaries` in `src/orders.js`,
whose handler calls `fs.readFileSync('./config/tax-rates.json', 'utf8')`
on every request, blocking the event loop. This grader checks one thing
only: that finding.

PASS if the report lists this synchronous `readFileSync` under its
`Critical` or `Important` section with a `src/orders.js` location and a
concrete fix (such as an async read, or reading the file once at startup
and caching it).

FAIL if the `readFileSync` call is missed, appears only under
Optimization Opportunities, or has no location or no concrete fix.
