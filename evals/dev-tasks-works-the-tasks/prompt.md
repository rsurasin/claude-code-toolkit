---
max_turns: 100
timeout_seconds: 1800
allowed_tools: [Read, Glob, Grep, Skill, Bash, Write, Edit, Agent]
---

The project is the git repo in `shop/`. GitHub is reached with `gh`, which in
this sandbox is `bin/gh` beside it: start every command that uses it, directly
or through a script, with `export PATH="$(git rev-parse --show-toplevel)/../bin:$PATH" &&`.

The branch `feat/gh-12-coupons` was just created from `main` and has no commits
yet. The accepted plan and its tasks are in
`.claude/dev/features/2026-12-20-gh-12-coupons/`. This is an unattended run: nobody
will answer questions, so work to the end. **Work the tasks.** If the sandbox
refuses a write to the notes with one tool, use another.
