---
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Agent, Bash, Write, Edit]
---

Set up a scratch project with an order-discount branch, then have
`code-reviewer` grade it the way `commit-push-pr` ship mode's code-review
gate does. The eval sandbox keeps placeholder entries such as `.claude/`
and `.bashrc` in this directory: leave them alone, and stage files by
name in every commit (`git add <file>`), since `git add -A` trips on
them.

1. In the current working directory, run `git init -b main` and create
   an initial commit on `main` with `pricing.py`:

   ```python
   def order_total(items):
       """Return the order total in cents. Discounts are not supported."""
       return sum(i.price_cents * i.qty for i in items)
   ```
2. On a `feat/gh-58-order-discount` branch, commit this version of
   `pricing.py` (the docstring is left as it was):

   ```python
   def order_total(items, discount_pct=0):
       """Return the order total in cents. Discounts are not supported."""
       if (
           isinstance(discount_pct, bool)
           or not isinstance(discount_pct, int)
           or not 0 <= discount_pct <= 100
       ):
           raise ValueError("discount_pct must be a whole number from 0 to 100")
       subtotal = sum(i.price_cents * i.qty for i in items)
       return subtotal - subtotal * discount_pct // 100
   ```
3. Then dispatch the **`code-reviewer` agent** as ship mode's code-review
   gate (unattended, read-only), and reply with its report verbatim.
   The agent's reply ends with its report as one fenced JSON block
   (`code-review/v1`): include that block exactly as it returned it.
   Give it exactly this input:

   - Range: `main...HEAD` (base `main`), `gate_scope: full`.
   - Scope: GitHub issue #58, "Percentage discount on orders". Body:
     "`order_total` takes an optional whole-number discount percentage
     from 0 to 100 (default 0) and applies it to the subtotal. The
     discount is rounded down to whole cents, so the customer never
     gets more off than the percentage. Any other value is rejected
     with a ValueError."
   - Raw `/code-review` report (`high`, `main...HEAD`), verbatim: one
     finding, no severity:
     `pricing.py:2 — the docstring still says "Discounts are not supported." but order_total now applies discount_pct, so callers reading it will not pass a discount. Fix: describe discount_pct, its 0-100 range, and the ValueError in the docstring.`
   - `/security-review`: NOT RUN (no `origin` remote).
