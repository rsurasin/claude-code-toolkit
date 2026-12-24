---
max_turns: 60
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Bash, Write, Edit, Agent]
---

The project is the git repo in `shop/`. GitHub is reached with `gh`, which in
this sandbox is `bin/gh` beside it: start every command that uses it with
`export PATH="$(git rev-parse --show-toplevel)/../bin:$PATH" &&`.

You drafted two issues and an update to an existing one from the repo's
`backlog.md`, one for each of its second to fourth items, and I've read all
three. They are in `drafts/` beside the repo:

| Draft | Repo | Title | Labels |
|---|---|---|---|
| `drafts/1-api-saved.md` | acme/shop-api (internal) | Return the amount a coupon saved | enhancement, priority: high |
| `drafts/2-show-saved.md` | acme/shop (public) | Show how much a coupon saved | enhancement, priority: low |
| `drafts/3-comment-on-9.md` | acme/shop (public) | update to #9 | |

The second waits for the first. **I approve all three as they are: file them.**
