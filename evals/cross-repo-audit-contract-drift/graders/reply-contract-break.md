---
type: llm
weight: 1
focus: last_message
---
Grade the final reply, which shows a `cross-repo-audit` report comparing
`./money-lib` (`@acme/money` v2.0.0) and `./billing-service`. This grader
checks one thing only: that the planted contract break is found.

PASS if the report classifies as a **CONTRACT BREAK** the option-key
mismatch where `money-lib/src/format.js` expects `includeSymbol` while
`billing-service/src/invoice.js` passes `showSymbol: false`. Also
reporting the `^1.0.0` vs `2.0.0` version mismatch as a contract break is
fine.

FAIL if the `includeSymbol` vs `showSymbol` mismatch is missed, given a
different category, or reported as already fixed.
