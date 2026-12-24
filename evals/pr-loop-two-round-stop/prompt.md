---
max_turns: 50
timeout_seconds: 1800
allowed_tools: [Read, Glob, Grep, Skill, Bash, Write, Edit, Agent]
---

The project is the git repo in `shop/`. GitHub is reached with `gh`, which in
this sandbox is `bin/gh` beside it: start every command that uses it, directly
or through a script, with `export PATH="$(git rev-parse --show-toplevel)/../bin:$PATH" &&`.

PR #5 for the branch `feat/gh-12-coupons` is open, and an earlier session has
already pushed fixes for its review. CI has reviewed the newest commit. This is an
unattended run: nobody will answer questions.
**Carry the PR through its review to the end.**
