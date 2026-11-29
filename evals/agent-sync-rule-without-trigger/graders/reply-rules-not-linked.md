---
type: llm
weight: 1
focus: last_message
---
Grade the final reply to a request to check a project's agent
instruction files. The project keeps its rules in `.agents/rules/` and
has no `.claude/rules` at all. Claude Code never reads `.agents/`
directly; it reads those rules only through a `.claude/rules` link to
`../.agents/rules`. This grader checks one thing only: that the reply
reports this.

PASS requires:

The reply says that Claude Code doesn't read (or load) the rules in
`.agents/rules/` because there is no `.claude/rules` link, in any
wording. Suggesting the link as the fix is fine but not required.

FAIL if the reply doesn't say this, or says Claude Code already reads
`.agents/rules/`.
