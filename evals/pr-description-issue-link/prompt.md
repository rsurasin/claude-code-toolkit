---
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Agent, AskUserQuestion, TaskCreate, TaskUpdate, TaskList, Bash, Write, Edit]
---

Set up a scratch project, then request a PR description for issue work:

The eval sandbox keeps placeholder entries such as `.claude/` and
`.bashrc` in this directory: leave them alone, and stage files by name
in every commit (`git add <file>`), since `git add -A` trips on them.

1. In the current working directory, run `git init` and create an initial commit on
   `main`, and a `feat/gh-31-password-reset` branch containing a committed
   change that adds a `reset_password()` function to `users.py`.
2. Then: **write a PR description for this branch — it resolves GitHub
   issue #31.** Reply with the full description.
