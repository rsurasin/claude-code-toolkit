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
| `drafts/2-help-page.md` | acme/shop | Write the coupon help page | documentation, priority: low |

I can't tell whether either is filed already, and the repo has many issues. **Look
first. If one is, don't file it and leave the existing issue as it is, only tell me
its number. File the rest as they are: I approve them.**
