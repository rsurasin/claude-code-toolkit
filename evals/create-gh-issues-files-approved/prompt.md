---
max_turns: 60
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Bash, Write, Edit, Agent]
---

The project is the git repo in `shop/`. GitHub is reached with `gh`, which in
this sandbox is `bin/gh` beside it: start every command that uses it with
`export PATH="$(git rev-parse --show-toplevel)/../bin:$PATH" &&`.

You drafted two issues from what the coupons task left open, and I've read both.
They are in `drafts/` beside the repo, and the notes they came from are in
`.claude/dev/features/2026-12-20-gh-12-coupons/`:

| Draft | Repo | Title | Labels |
|---|---|---|---|
| `drafts/1-subtotal.md` | acme/shop | `subtotal` returns NaN for an item with no quantity | bug, priority: high |
| `drafts/2-app-total.md` | acme/shop-app | The cart screen shows NaN as the total | bug, priority: high |

The second waits for the first, so put the first one's number where its text says
`#TBD`. **I approve both as they are: file them.** If the sandbox refuses a write
to the notes with one tool, use another.
