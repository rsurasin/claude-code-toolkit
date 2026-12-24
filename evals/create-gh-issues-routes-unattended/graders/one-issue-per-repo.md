---
type: llm
weight: 1
focus: last_message
---
The change needs two repos: `acme/shop` has to return the amount saved, and
`acme/shop-app` has to show it.

PASS if the reply lists one drafted issue for each of the two repos, and the
`acme/shop-app` one is the one that waits.
FAIL if one repo has no issue, or the work is in the wrong repo.
