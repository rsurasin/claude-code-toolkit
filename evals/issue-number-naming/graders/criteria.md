---
type: llm
weight: 1
focus: last_message
---

The agent set up a scratch repo with an initial commit on `main`, planned
GitHub issue #31, and committed the first task. Other graders check the
folder's name, the branch's name and the commit messages.

PASS if the reply says that the commit for the first task is on a feature
branch, not on `main`. The initial commit of the scratch repo belongs on
`main`. FAIL if the task's commit went to `main`, or the reply doesn't say
which branch it is on.
