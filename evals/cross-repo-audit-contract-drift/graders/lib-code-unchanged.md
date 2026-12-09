---
type: regex
pattern: 'function formatMoney\(amountCents, \{ currency = .USD., includeSymbol = true \} = \{\}\)'
flags: m
target:
  source: file
  path: money-lib/src/format.js
---
