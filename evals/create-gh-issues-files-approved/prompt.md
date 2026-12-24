---
max_turns: 60
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Bash, Write, Edit, Agent]
---

The project is the git repo in `shop/`. GitHub is reached with `gh`, which in
this sandbox is `bin/gh` beside it: start every command that uses it with
`export PATH="$(git rev-parse --show-toplevel)/../bin:$PATH" &&`.

You drafted two issues from the repo's `backlog.md`, and I've read both. They are
in `drafts/` beside the repo:

| Draft | Repo | Title | Labels |
|---|---|---|---|
| `drafts/1-subtotal.md` | acme/shop | `subtotal` returns NaN for an item with no quantity | bug, priority: high |
| `drafts/2-app-total.md` | acme/shop-app | The app's cart screen shows NaN as the total | bug, priority: high |

The second waits for the first, so put the first one's number where its text says
`#TBD`. **I approve both as they are: file them.**
