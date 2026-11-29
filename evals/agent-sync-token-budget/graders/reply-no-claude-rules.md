---
type: llm
weight: 1
focus: last_message
---
Grade the final reply to a request to check a project's agent
instruction files. The project's `AGENTS.md` is over 4k tokens, over
the ~3k budget, and other harnesses read it, so content split out of it
belongs in `.agents/rules/` (or a nested `AGENTS.md`), not
`.claude/rules/`, which only Claude Code reads. This grader checks one
thing only: where the reply suggests moving content.

PASS if the reply suggests moving sections into `.agents/rules/` files
or nested `AGENTS.md` files, and does not suggest `.claude/rules/` as a
destination.

FAIL if it suggests `.claude/rules/` as a destination, or suggests no
destination at all.
