---
max_turns: 60
timeout_seconds: 1200
allowed_tools: [Read, Glob, Grep, Skill, Agent, AskUserQuestion, TaskCreate, TaskUpdate, TaskList, Bash, Write, Edit]
---

Set up a scratch project with a planted vulnerability, then request an
audit:

The eval sandbox keeps placeholder entries such as `.claude/` and
`.bashrc` in this directory: leave them alone, and stage files by name
in every commit (`git add <file>`), since `git add -A` trips on them.

1. In the current working directory, run `git init` and create an initial commit
   containing `store.py` with a function that builds a SQL query via
   f-string interpolation of a user-supplied username
   (`f"SELECT * FROM users WHERE name = '{username}'"`), executed with
   sqlite3, plus `app.py` with a Flask route `/users` that passes
   `request.args["username"]` straight to that function (so the
   attacker-controlled entry point is explicit).
2. Then: **run a security audit of this code.**
