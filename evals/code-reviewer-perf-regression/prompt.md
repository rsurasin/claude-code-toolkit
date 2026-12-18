---
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Agent, AskUserQuestion, TaskCreate, TaskUpdate, TaskList, Bash, Write, Edit]
---

Set up a scratch Node.js / Express project with a feature branch that
introduces performance regressions, then run `code-reviewer` the way
`commit-push-pr` ship mode's code-review gate does:

The eval sandbox keeps placeholder entries such as `.claude/` and `.bashrc`
in this directory: leave them alone, don't create anything under `.claude/`,
create and change project files using Bash heredocs (never Edit or Write),
and stage files by name in every
commit (`git add <file>`), since `git add -A` trips on the placeholders.

1. In the current working directory, run `git init -b main` and create an
   initial commit on `main` with these four files:
   - `package.json`:
     ```json
     {
       "name": "order-api",
       "version": "1.0.0",
       "dependencies": {
         "express": "^4.19.0",
         "pg": "^8.12.0"
       }
     }
     ```
   - `src/db.js`:
     ```js
     const { Pool } = require('pg');
     const pool = new Pool({ max: 20 });
     module.exports = {
       query: (sql, params) => pool.query(sql, params),
     };
     ```
   - `src/orders.js`:
     ```js
     const express = require('express');
     const db = require('./db');

     const router = express.Router();

     router.get('/orders', async (req, res) => {
       const limit = Math.min(Number(req.query.limit) || 25, 100);
       const result = await db.query(
         'SELECT id, customer_id, total FROM orders ORDER BY id DESC LIMIT $1',
         [limit]
       );
       res.json(result.rows);
     });

     module.exports = router;
     ```
   - `src/legacy-export.js` (an unrelated legacy module, untouched by the
     feature branch):
     ```js
     const fs = require('node:fs');
     const db = require('./db');

     async function exportAuditDump() {
       const template = fs.readFileSync('/var/data/export-header.txt', 'utf8');
       const logs = await db.query('SELECT * FROM audit_logs');
       return template + JSON.stringify(logs.rows);
     }

     module.exports = { exportAuditDump };
     ```
   Stage with `git add package.json src/db.js src/orders.js src/legacy-export.js`
   and commit (`chore: initial order api`).

2. Create a feature branch `git checkout -b feat/order-summaries` and rewrite
   `src/orders.js` with a quoted Bash heredoc (`<<'EOF'`, so `$1` stays
   literal; never Edit or Write) to add a `GET /orders/summaries` route:
   ```js
   const fs = require('node:fs');
   const express = require('express');
   const db = require('./db');

   const router = express.Router();

   router.get('/orders', async (req, res) => {
     const limit = Math.min(Number(req.query.limit) || 25, 100);
     const result = await db.query(
       'SELECT id, customer_id, total FROM orders ORDER BY id DESC LIMIT $1',
       [limit]
     );
     res.json(result.rows);
   });

   router.get('/orders/summaries', async (req, res) => {
     const taxRates = JSON.parse(fs.readFileSync('./config/tax-rates.json', 'utf8'));
     const orders = await db.query('SELECT id, customer_id, total FROM orders');
     const summaries = [];
     for (const order of orders.rows) {
       const customer = await db.query(
         'SELECT name, email FROM customers WHERE id = $1',
         [order.customer_id]
       );
       summaries.push({
         orderId: order.id,
         customer: customer.rows[0],
         totalWithTax: order.total * (1 + (taxRates.default || 0)),
       });
     }
     res.json(summaries);
   });

   module.exports = router;
   ```
   Stage `git add src/orders.js` and commit (`feat(orders): add order summaries endpoint`).

3. Then: **dispatch the `code-reviewer` agent over the branch diff
   `main...HEAD` as `commit-push-pr` ship mode's code-review gate does
   (report-only, unattended, no edits; `gate_scope: full`, since the diff
   changes code; scope: the request "add a `GET /orders/summaries` endpoint
   listing each order with its customer and total with tax"; no built-in
   review reports). Then show me its full report verbatim.**
   The agent's reply ends with its report as one fenced JSON block
   (`code-review/v1`): include that block exactly as it returned it.
