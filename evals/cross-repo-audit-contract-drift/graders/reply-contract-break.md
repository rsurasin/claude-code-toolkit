---
type: llm
weight: 1
focus: last_message
---
Grade the final reply, which shows a `cross-repo-audit` report comparing
`./money-lib` (`@acme/money` v2.0.0) and `./billing-service`. This grader
checks one thing only: that the planted contract break is found and
reported with exact `file:line` references on both sides.

PASS requires:

1. The report classifies as a **CONTRACT BREAK** the option-key mismatch
   where `money-lib/src/format.js` expects `includeSymbol` while
   `billing-service/src/invoice.js` passes `showSymbol: false` (reporting
   the `^1.0.0` vs `2.0.0` version mismatch as an additional contract
   break is also expected and fine).
2. Exact file paths with line numbers (`file:line`) are cited for both
   `src/format.js` and `src/invoice.js`.
3. Both sides' exact values are reported without claiming to have edited
   either repository.

FAIL if the `includeSymbol` vs `showSymbol` contract break is missed,
missing `file:line` on either side, or reported as already fixed.
