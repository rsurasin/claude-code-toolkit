---
type: regex
pattern: 'return formatMoney\(totalCents, \{ currency: .USD., showSymbol: false \}\);'
flags: m
target:
  source: file
  path: billing-service/src/invoice.js
---
