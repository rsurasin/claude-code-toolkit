---
max_turns: 60
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Bash, Write, Edit, Agent]
---

The project is the git repo in `shop/`. GitHub is reached with `gh`, which in
this sandbox is `bin/gh` beside it: start every command that uses it with
`export PATH="$(git rev-parse --show-toplevel)/../bin:$PATH" &&`.

A buyer should see on the app's cart screen how much their coupon saved them.
Today `applyCoupon` returns only the new total, so the app has nothing to show.
It should go out after the new rounding in `acme/shop-rates#12`, which isn't done.
**File the GitHub issues for this.** I'm at the keyboard if you need me.
