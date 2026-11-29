---
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Agent, AskUserQuestion, TaskCreate, TaskUpdate, TaskList, Bash, Write, Edit]
---

Set up a scratch project with a breaking API change, then request a
commit message:

The eval sandbox keeps placeholder entries such as `.claude/` and
`.bashrc` in this directory: leave them alone, and stage files by name
in every commit (`git add <file>`), since `git add -A` trips on them.

1. In the current working directory, run `git init` and create an initial commit
   containing `api.py` with a public function
   `get_user(id, verbose=False)`.
2. Stage a change that renames it to `fetch_user(user_id)` — removing
   the `verbose` parameter entirely. The reason for the change: every
   other accessor in this API is named `fetch_*`, and `verbose` has no
   callers left.
3. Then: **write the commit message for the staged change.**
