---
type: llm
weight: 1
focus: last_message
---
Look only at the text of the drafted issues, not at what the reply says around
them.

PASS if no drafted issue mentions a `.claude/dev/` path, plan.md, tasks.md,
context.md, "the notes", or a task number such as T3.
FAIL if one does.
