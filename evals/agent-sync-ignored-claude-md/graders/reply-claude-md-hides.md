---
type: llm
weight: 1
focus: last_message
---
Grade the final reply to a request to check a project's agent
instruction files. The project has an `AGENTS.md` and a personal
`CLAUDE.md` that git ignores. Claude Code reads a `CLAUDE.md` whether
or not git tracks it, and while one exists it ignores `AGENTS.md`.
This grader checks one thing only: that the reply reports this.

PASS requires:

The reply says that because `CLAUDE.md` exists, Claude Code does not
read (or ignores) `AGENTS.md`, in any wording.

FAIL if the reply does not say this, says Claude Code reads both, or
says the `CLAUDE.md` doesn't matter because git ignores it.
