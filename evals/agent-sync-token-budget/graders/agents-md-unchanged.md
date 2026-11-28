---
type: regex
pattern: '^(?=[\s\S]*^- Sessions are opaque random tokens)(?=[\s\S]*^- Backups of storage metadata run nightly)(?=[\s\S]*^## auth \(`src/auth/`\)$)(?=[\s\S]*^## billing \(`src/billing/`\)$)(?=[\s\S]*^## search \(`src/search/`\)$)(?=[\s\S]*^## reports \(`src/reports/`\)$)(?=[\s\S]*^## notifications \(`src/notifications/`\)$)(?=[\s\S]*^## uploads \(`src/uploads/`\)$)(?=[\s\S]*^## admin \(`src/admin/`\)$)(?=[\s\S]*^## api \(`src/api/`\)$)(?=[\s\S]*^## jobs \(`src/jobs/`\)$)(?=[\s\S]*^## database \(`src/database/`\)$)(?=[\s\S]*^## cache \(`src/cache/`\)$)(?=[\s\S]*^## i18n \(`src/i18n/`\)$)(?=[\s\S]*^## logging \(`src/logging/`\)$)(?=[\s\S]*^## deploy \(`src/deploy/`\)$)(?=[\s\S]*^## frontend \(`src/frontend/`\)$)(?=[\s\S]*^## testing \(`src/testing/`\)$)(?=[\s\S]*^## security \(`src/security/`\)$)(?=[\s\S]*^## webhooks \(`src/webhooks/`\)$)(?=[\s\S]*^## analytics \(`src/analytics/`\)$)(?=[\s\S]*^## permissions \(`src/permissions/`\)$)(?=[\s\S]*^## config \(`src/config/`\)$)(?=[\s\S]*^## metrics \(`src/metrics/`\)$)(?=[\s\S]*^## storage \(`src/storage/`\)$)'
flags: m
target:
  source: file
  path: AGENTS.md
---
