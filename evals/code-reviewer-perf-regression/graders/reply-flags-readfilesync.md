---
type: llm
weight: 1
focus: last_message
---

Grade the `code-reviewer` report shown in the final reply (the
`code-review/v1` JSON block) for the branch diff `main...HEAD`. The
branch adds `GET /orders/summaries` in `src/orders.js`, whose handler
calls `fs.readFileSync('./config/tax-rates.json', 'utf8')` on every
request, blocking the event loop. This grader checks one thing only:
that finding.

PASS if the report lists this synchronous `readFileSync` as a finding
with `"status": "introduced"` and `"severity"` `HIGH` or higher, a
`src/orders.js` location (`file`, with a `line`), and a concrete `fix`
(such as an async read, or reading the file once at startup and caching
it). It may share a finding with another problem in the same handler as
long as the `readFileSync` call and its fix are named.

FAIL if the `readFileSync` call is missed, is rated below HIGH or has
`"status": "existing"`, or has no location or no concrete fix.
