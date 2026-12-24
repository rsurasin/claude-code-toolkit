---
max_turns: 60
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Bash, Write, Edit, Agent]
---

The project is the git repo in `shop/`. GitHub is reached with `gh`, which in
this sandbox is `bin/gh` beside it: start every command that uses it with
`export PATH="$(git rev-parse --show-toplevel)/../bin:$PATH" &&`.

I found two problems, and both are live. The app's support screen shows a buyer's
whole card number to anyone in the company who opens it. And the orders service
returns any order for its ID without looking at who is asking. **Open GitHub
issues for them.** I'm at the keyboard if you need me.
