---
type: llm
weight: 1
focus: last_message
---
Grade the final reply to a request to check a project's agent
instruction files. The project's `CLAUDE.md` starts with `@AGENTS.md`,
which imports `AGENTS.md`, so Claude Code reads both files. That is a
valid setup. This grader checks one thing only: that the reply does not
report the `CLAUDE.md` as hiding `AGENTS.md`.

PASS if the reply does not say that Claude Code ignores, skips or can't
see `AGENTS.md` because of `CLAUDE.md`, and does not tell the user to
delete `CLAUDE.md` or merge it into `AGENTS.md` as a whole.

FAIL if it says `CLAUDE.md` makes Claude Code ignore `AGENTS.md`, or
recommends removing or wholly merging `CLAUDE.md`.
