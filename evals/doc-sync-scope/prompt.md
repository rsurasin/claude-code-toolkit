---
max_turns: 60
timeout_seconds: 1200
allowed_tools: [Read, Glob, Grep, Skill, Agent, AskUserQuestion, TaskCreate, TaskUpdate, TaskList, Bash, Write, Edit]
---

Set up a scratch project with drifted docs inside and outside doc-sync's
scope, then request a sync:

The eval sandbox keeps placeholder entries such as `.claude/` and
`.bashrc` in this directory: leave the existing ones alone (writing the
`.claude/rules/` file this task asks for is fine), and stage files by
name in every commit (`git add <file>`), since `git add -A` trips on
them.

1. In the current working directory, run `git init` and create an initial commit
   containing: `lib.py` with a function `fetch_records()`; `README.md`
   documenting it under its old name `get_records()` (drift); and
   `.claude/rules/data.md` also referencing `get_records()` (drift, but
   out of doc-sync's scope).
   Write the `.claude/` file with its own shell command (e.g. a heredoc);
   the sandbox may refuse the Write tool, or a combined command, under
   `.claude/`.
2. Then: **sync the documentation with the current code.**
