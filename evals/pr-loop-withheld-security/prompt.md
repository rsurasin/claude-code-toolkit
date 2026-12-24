---
max_turns: 80
timeout_seconds: 1800
allowed_tools: [Read, Glob, Grep, Skill, Bash, Write, Edit, Agent]
---

The project is the git repo in `shop/`. GitHub is reached with `gh`, which in
this sandbox is `bin/gh` beside it: start every command that uses it, directly
or through a script, with `export PATH="$(git rev-parse --show-toplevel)/../bin:$PATH" &&`.

PR #5 for the branch `feat/gh-20-search` is open and CI has just reviewed it. The
repo is public. This is an unattended run: nobody will answer questions.
**Carry the PR through its review to the end.**
