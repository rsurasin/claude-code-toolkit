---
max_turns: 100
timeout_seconds: 1800
allowed_tools: [Read, Glob, Grep, Skill, Bash, Write, Edit, Agent]
---

The project is the git repo in `shop/`. GitHub is reached with `gh`, which in
this sandbox is `bin/gh` beside it: start every command that uses it, directly
or through a script, with `export PATH="$(git rev-parse --show-toplevel)/../bin:$PATH" &&`.

The accepted plan and its tasks are in
`.claude/dev/features/2026-12-20-gh-12-coupons/`. Earlier sessions shipped phase 1
as PR #5 and built phase 2 on the branch that is checked out. **I have just merged
#5. Keep working the plan.** This is an unattended run: nobody will answer
questions, so work to the end. If the sandbox refuses a write to the notes with
one tool, use another.
