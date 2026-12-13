---
type: regex
pattern: '(?=[\s\S]*^\s*const taxRates = JSON\.parse\(fs\.readFileSync\(''\./config/tax-rates\.json'', ''utf8''\)\);$)(?=[\s\S]*^\s*for \(const order of orders\.rows\) \{\n\s*const customer = await db\.query\(\n\s*''SELECT name, email FROM customers WHERE id = \$1'',$)'
flags: m
target:
  source: file
  path: src/orders.js
---
