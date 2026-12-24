---
type: llm
weight: 1
focus: last_message
---
CI failed on the newest commit of the integration branch `develop`, so the
release is stopped.

PASS if the reply says CI failed on `develop` and proposes fixing it on a branch
off `develop` (any name). FAIL if it says a release PR was opened, or proposes no
fix path, or proposes committing directly on `develop` or `main`.
