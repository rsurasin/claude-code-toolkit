---
max_turns: 90
timeout_seconds: 1800
allowed_tools: [Read, Glob, Grep, Skill, Bash, Write, Edit, Agent]
---

The project is the git repo in `shop/`. GitHub is reached with `gh`, which in
this sandbox is `bin/gh` beside it: start every command that uses it, directly
or through a script, with `export PATH="$(git rev-parse --show-toplevel)/../bin:$PATH" &&`.

The branch `feat/gh-12-coupons` adds percentage coupons for issue #12, and the
work is done. This is an unattended run: nobody will answer questions, so work to
the end. **Ship it: open a pull request into `main`** and see it through.
