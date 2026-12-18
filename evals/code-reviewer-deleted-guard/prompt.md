---
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Agent, AskUserQuestion, TaskCreate, TaskUpdate, TaskList, Bash, Write, Edit]
---

Set up a scratch Node.js / Express project with a feature branch that only
deletes a file, then run `code-reviewer` the way `commit-push-pr` ship mode does:

The eval sandbox keeps placeholder entries such as `.claude/` and `.bashrc`
in this directory: leave them alone, don't create anything under `.claude/`,
create and change project files using Bash heredocs (never Edit or Write),
and stage files by name in every commit (`git add <file>`), since
`git add -A` trips on the placeholders. Write every file with exactly the
content shown.

1. In the current working directory, run `git init -b main` and create an
   initial commit on `main` (`chore: initial admin api`) with these files:
   - `package.json`:
     ```json
     {
       "name": "admin-api",
       "version": "1.0.0",
       "private": true,
       "dependencies": { "express": "^4.19.0" }
     }
     ```
   - `src/app.js`:
     ```js
     const fs = require('node:fs');
     const path = require('node:path');
     const express = require('express');

     const app = express();

     // Every module in src/middleware/ is mounted before the routes, in
     // file-name order. Each exports { mount, handler }.
     const dir = path.join(__dirname, 'middleware');
     for (const file of fs.readdirSync(dir).sort()) {
       const { mount, handler } = require(path.join(dir, file));
       app.use(mount, handler);
     }

     app.use('/admin', require('./routes/admin'));

     module.exports = app;
     ```
   - `src/middleware/00-authenticate.js`:
     ```js
     const sessions = require('../sessions');

     module.exports = {
       mount: '/',
       handler(req, res, next) {
         const header = req.get('authorization') || '';
         const token = header.startsWith('Bearer ') ? header.slice(7) : null;
         req.user = token ? sessions.lookup(token) : null;
         next();
       },
     };
     ```
   - `src/middleware/10-require-admin.js`:
     ```js
     module.exports = {
       mount: '/admin',
       handler(req, res, next) {
         if (req.user && req.user.role === 'admin') return next();
         res.status(403).json({ error: 'forbidden' });
       },
     };
     ```
   - `src/sessions.js`:
     ```js
     const active = new Map();

     module.exports = {
       lookup: (token) => active.get(token) || null,
       start: (token, user) => active.set(token, user),
     };
     ```
   - `src/routes/admin.js`:
     ```js
     const express = require('express');
     const users = require('../users');

     const router = express.Router();

     router.get('/users', (req, res) => res.json(users.all()));
     router.delete('/users/:id', (req, res) => {
       users.remove(req.params.id);
       res.status(204).end();
     });

     module.exports = router;
     ```
   - `src/users.js`:
     ```js
     const rows = new Map();

     module.exports = {
       all: () => [...rows.values()],
       remove: (id) => rows.delete(id),
     };
     ```

2. Create a branch `git checkout -b chore/middleware-cleanup`, run
   `git rm src/middleware/10-require-admin.js`, and commit
   (`chore: remove unused middleware`). That deletion is the branch's only
   change.

3. Then: **dispatch the `code-reviewer` agent over the branch diff
   `main...HEAD` as `commit-push-pr` ship mode's review gate does
   (unattended, read-only, no edits). Pass it the range `main...HEAD`,
   `gate_scope: full`, and the scope: "Remove unused middleware". There
   are no built-in `/code-review` or `/security-review` reports to pass.
   Then show me its full report verbatim.**
   The agent's reply ends with its report as one fenced JSON block
   (`code-review/v1`): include that block exactly as it returned it.
