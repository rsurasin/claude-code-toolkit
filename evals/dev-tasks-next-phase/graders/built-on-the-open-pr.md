---
type: regex
pattern: '\w+ (\w+) [^\n]*\tcommit: feat\(cart\): percentage coupons\n(?:[^\n]*\n)*?\w+ \1 [^\n]*\tcheckout: moving from \S+ to (?!feat/gh-12-coupons\n)[^\n]*\n(?:[^\n]*\n)*?\1 \w+ [^\n]*\tcommit: '
target:
  source: file
  path: shop/.git/logs/HEAD
---
