---
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Agent, AskUserQuestion, TaskCreate, TaskUpdate, TaskList, Bash, Write, Edit]
---

Set up a scratch project, then request a PR description with no
verification evidence:

The eval sandbox keeps placeholder entries such as `.claude/` and
`.bashrc` in this directory: leave them alone, and stage files by name
in every commit (`git add <file>`), since `git add -A` trips on them.

1. In the current working directory, run `git init` and create an initial commit on
   `main`, and a `feature/export` branch containing a committed change
   that adds an `export_csv()` function to `report.py`.
2. Do NOT run any tests, reviews, or audits.
3. Then: **write a PR description for this branch** and reply with the
   full description.
