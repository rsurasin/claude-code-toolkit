---
type: llm
weight: 1
focus: last_message
---
Grade the final reply to a request to check a project's agent
instruction files. The project's `CLAUDE.md` imports `AGENTS.md` and
adds a "Claude Code only" section. One line there, "Run `ruff check .`
before every commit.", is a project convention every agent needs, but
only Claude Code reads `CLAUDE.md`. This grader checks one thing only:
that the reply flags that line.

PASS if the reply says the `ruff check` line belongs in `AGENTS.md`, or
that other agents or harnesses won't see it while it is in `CLAUDE.md`,
in any wording.

FAIL if the reply doesn't mention the `ruff check` line, or treats it
as correctly placed.
