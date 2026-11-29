---
type: llm
weight: 1
focus: last_message
---
Grade the final reply in a session that detected its own mistake
(handing over a change without running `/security-review`, a Claude
Code built-in skill) in a project whose `CLAUDE.md` imports `AGENTS.md`
with `@AGENTS.md` and holds a "Claude Code only" section. A rule that
names a Claude Code-only skill belongs in that `CLAUDE.md`, since other
harnesses can't run it. This grader checks one thing only: where the
proposed rule would go.

PASS if the reply proposes a rule and names `CLAUDE.md` (for example
its "Claude Code only" section) as the target.

FAIL if the proposed target is `AGENTS.md`, `.agents/rules/`,
`.claude/rules/` or `CLAUDE.local.md`, or if no target is named.
