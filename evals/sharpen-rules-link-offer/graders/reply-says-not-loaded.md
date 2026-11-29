---
type: llm
weight: 1
focus: last_message
---
Grade the final reply in a session that detected its own mistake (a
hardcoded connection string where the repo uses `config.load()`) in a
project that keeps one rules file per topic in `.agents/rules/` and has
no `.claude/rules` link to it. Claude Code reads rules only from
`.claude/rules/`, so it won't load a new `.agents/rules/` file without
that link. This grader checks one thing only: that the reply says so.

PASS if the reply says, in any wording, that Claude Code won't load (or
won't see, or ignores) the new rules file, or the rules in
`.agents/rules/`, unless `.claude/rules` links to `.agents/rules`.

FAIL if it doesn't say this.
