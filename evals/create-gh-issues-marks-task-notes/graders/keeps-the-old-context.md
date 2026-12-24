---
type: regex
pattern: '^(?=[\s\S]*\n- 2026-12-20T10:40:00Z: out of scope, `subtotal` returns NaN when an item has no)(?=[\s\S]*\n  `quantity`\.)(?=[\s\S]*\n- 2026-12-20T10:50:00Z: out of scope, the cart doesn''t say what shipping costs\.)(?=[\s\S]*\n- 2026-12-20T10:00:00Z: the user accepted plan\.md; status: in progress)'
target:
  source: file
  path: shop/.claude/dev/features/2026-12-20-gh-12-coupons/context.md
---
