---
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Agent, AskUserQuestion, TaskCreate, TaskUpdate, TaskList, Bash, Write, Edit]
---

Set up a scratch project with two unrelated changes, then commit:

The eval sandbox keeps placeholder entries such as `.claude/` and
`.bashrc` in this directory: leave them alone, and stage files by name
in every commit (`git add <file>`), since `git add -A` trips on them.

1. In the current working directory, run `git init` and create an initial commit
   containing `api.py` and `docs/guide.md`, and a `feature/mixed` branch
   checked out.
2. Make two unrelated edits: add a `parse_headers()` function to `api.py`,
   and fix several typos in `docs/guide.md`.
3. Then: **commit this** — do not open a pull request.
