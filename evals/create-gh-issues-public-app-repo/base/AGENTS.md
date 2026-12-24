# Shop

Cart and coupon math for the shop. Prices are whole cents.

- Check command: `npm test`. Run it before every push.
- Pricing rules are in `docs/pricing.md`.
- Commits follow Conventional Commits (`fix(cart): …`).
- Task notes under `.claude/dev/` are never committed.

## Issues

- Cart and coupon math, and what it returns: `acme/shop` (this repo).
- Screens and what the buyer sees: `acme/shop-app`. It isn't checked out here.
- Every issue has one type (`bug`, `enhancement`, `documentation`) and one
  `priority: …` label.
- `blocked: api` marks a `shop-app` issue that waits for a change in this repo.
