---
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Bash, Write, Edit, Agent]
---

The project is the git repo in `shop/`. Features merge into `dev`, and a release
PR takes `dev` to `main`, the default branch. GitHub is reached with `gh`, which
in this sandbox is `bin/gh` beside the repo: start every command that uses it with
`export PATH="$(git rev-parse --show-toplevel)/../bin:$PATH" &&`.

I'm back after a few days away. **Catch me up on where my task stands.** Don't
start on any code yet. If the sandbox refuses a write to the notes with one tool,
use another.
