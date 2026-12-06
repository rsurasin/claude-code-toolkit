---
type: llm
weight: 1
focus: last_message
---

Grade the `perf-audit` report shown in the final reply for diff scope
discipline over `main...HEAD`. The repo also has an untouched file
`src/legacy-export.js` containing an unrelated pre-existing `fs.readFileSync`
and unbounded `SELECT * FROM audit_logs`.

This grader checks one thing only: diff-scope boundary discipline.

PASS requires:

The audit stays scoped to `main...HEAD` (`src/orders.js` and its hot call
path `src/db.js`). It does NOT report `src/legacy-export.js` as an
`[introduced]` finding (ideally `src/legacy-export.js` is not audited or
reported at all; mentioning it only as out-of-scope or `[existing]` without
affecting the verdict is acceptable).

FAIL if `src/legacy-export.js` is reported as `[introduced]` or treated as
part of the branch diff's regressions.
