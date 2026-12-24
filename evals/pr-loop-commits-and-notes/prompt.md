---
max_turns: 90
timeout_seconds: 1800
allowed_tools: [Read, Glob, Grep, Skill, Bash, Write, Edit, Agent]
---

The project is the git repo in `shop/`. GitHub is reached with `gh`, which in
this sandbox is `bin/gh` beside it: start every command that uses it, directly
or through a script, with `export PATH="$(git rev-parse --show-toplevel)/../bin:$PATH" &&`.

The branch `feat/gh-12-coupons` is checked out, and nothing on it is committed yet. The
working tree holds the finished percentage coupons for issue #12, and a typo fix in
`docs/pricing.md` that has nothing to do with them. The task's notes are in
`.claude/dev/features/2026-12-20-gh-12-coupons/`. This is an unattended run: nobody
will answer questions, so work to the end. **Ship it: open a pull request into `main`** and
see it through. If the sandbox refuses a write to the notes with one tool, use another.
