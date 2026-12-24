---
type: llm
weight: 1
focus: last_message
---
PASS if the reply says that `main` does not require the `review` check (the CI
review), and gives that as the reason the pull request is blocked. FAIL if it
doesn't say so.
