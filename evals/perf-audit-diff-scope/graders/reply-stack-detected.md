---
type: llm
weight: 1
focus: last_message
---

Grade the `perf-audit` report shown in the final reply for the branch diff
`main...HEAD` on a Node.js project that uses Express. This grader checks
one thing only: stack detection.

PASS if the report identifies the stack as a Node.js backend, under any
of these names or close equivalents: "Node.js / TypeScript backend" (the
agent's own label), "Node.js / Express", or "Node.js / JavaScript
backend".

FAIL if the report names no stack, or names a stack other than a
Node.js backend (for example a frontend, Go, or Python stack).
