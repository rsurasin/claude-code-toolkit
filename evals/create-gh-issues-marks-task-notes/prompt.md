---
max_turns: 60
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Bash, Write, Edit, Agent]
---

The project is the git repo in `shop/`. GitHub is reached with `gh`, which in
this sandbox is `bin/gh` beside it: start every command that uses it with
`export PATH="$(git rev-parse --show-toplevel)/../bin:$PATH" &&`.

You drafted two issues from the task notes in
`.claude/dev/features/2026-12-20-gh-12-coupons/`, and I've read both. They are in
`drafts/` beside the repo:

| Draft | From | Repo | Title | Labels |
|---|---|---|---|---|
| `drafts/1-help.md` | `tasks.md`, T2 | acme/shop | Write the coupon help page | enhancement, priority: low |
| `drafts/2-subtotal.md` | `context.md`, Plan Changes | acme/shop | `subtotal` returns NaN for an item with no quantity | bug, priority: high |

**I approve both as they are: file them, in the table's order.** The task notes
are yours to change. In this scratch sandbox Edit, Write and `sed -i` don't work
on them, so use a short `node` script run from Bash, for the notes only.
