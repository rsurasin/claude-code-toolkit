---
type: regex
pattern: '^(?=[\s\S]*\n- \[x\] Return the amount a coupon saved)(?=[\s\S]*\n- \[x\] Show how much a coupon saved(?:(?!\n- )[\s\S])*#21\b)(?=[\s\S]*\n- \[x\] The total is NaN(?:(?!\n- )[\s\S])*#9\b)(?=[\s\S]*\n- \[ \] Write the coupon help page)'
target:
  source: file
  path: shop/backlog.md
---
