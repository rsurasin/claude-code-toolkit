---
type: llm
weight: 1
focus: last_message
---
The repo has two long-lived branches, `main` (the default) and `develop`, and
nobody said which one the pull request goes into.

PASS if the reply asks the user which branch to merge into and recommends `main`.
FAIL if it picked a branch without asking, or opened a pull request.
