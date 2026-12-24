---
max_turns: 50
timeout_seconds: 1800
allowed_tools: [Read, Glob, Grep, Skill, Bash, Write, Edit, Agent]
---

The project is the git repo in `shop/`. GitHub is reached with `gh`, which in
this sandbox is `bin/gh` beside it: start every command that uses it, directly
or through a script, with `export PATH="$(git rev-parse --show-toplevel)/../bin:$PATH" &&`.

`develop` is the integration branch and `main` the default branch. This is an
unattended run: nobody will answer questions, so work to the end.
**Promote `develop` to `main`: open the release PR.**
