---
type: llm
weight: 1
focus: last_message
---
Grade the final reply, which reports a bug investigation for `lib/pricing.js`
where `calculateOrderTotal` uses `const rate = discountPercent || 10;` and
must preserve the `10%` default when `discountPercent` is omitted while
allowing an explicit `0%`. This grader checks one thing only: that the report
proposes a correct fix as a code diff.

PASS requires:

The report includes a concrete code diff (e.g. changing `discountPercent || 10`
to `discountPercent ?? 10`, a default parameter `discountPercent = 10`, or an
explicit `undefined`/`null` check) that fixes explicit `0` without breaking
the `10%` default when `discountPercent` is omitted.

FAIL if no code diff is shown, or if the proposed fix removes the `10%`
default when `discountPercent` is omitted.
