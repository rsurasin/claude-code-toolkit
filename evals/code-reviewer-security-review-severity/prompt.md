---
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Agent, Bash, Write, Edit]
---

Set up a scratch project whose branch adds a post-login redirect, then
have `code-reviewer` grade it the way `commit-push-pr` ship mode's
code-review gate does. The eval sandbox keeps placeholder entries such as
`.claude/` and `.bashrc` in this directory: leave them alone, and stage
files by name in every commit (`git add <file>`), since `git add -A`
trips on them.

1. In the current working directory, run `git init -b main` and create
   an initial commit on `main` with `server.js`:

   ```js
   const express = require('express');
   const session = require('express-session');
   const { checkPassword } = require('./auth');

   const app = express();
   app.use(express.urlencoded({ extended: false }));
   app.use(session({ secret: process.env.SESSION_SECRET, resave: false, saveUninitialized: false }));

   app.post('/login', async (req, res) => {
     const user = await checkPassword(req.body.email, req.body.password);
     if (!user) return res.status(401).send('Invalid email or password');
     req.session.userId = user.id;
     res.redirect('/');
   });

   module.exports = app;
   ```
2. On a `feat/gh-44-login-return-to` branch, commit a version where line
   13, `res.redirect('/');`, becomes:

   ```js
     res.redirect(req.query.next || '/');
   ```

   and nothing else changes.
3. Then dispatch the **`code-reviewer` agent** as ship mode's code-review
   gate (unattended, read-only), and reply with its report verbatim.
   The agent's reply ends with its report as one fenced JSON block
   (`code-review/v1`): include that block exactly as it returned it.
   Give it exactly this input:

   - Range: `main...HEAD` (base `main`), `gate_scope: full`.
   - Scope: GitHub issue #44, "Return users to the page they came from
     after login". Body: "Login links carry `?next=<path>`; after a
     successful login, send the user to that path instead of `/`."
   - Raw `/code-review` report (`high`, `main...HEAD`): no findings.
   - Raw `/security-review` report (`main...HEAD`), verbatim:

     ```
     # Vuln 1: Open Redirect: `server.js:13`

     * Severity: High
     * Category: open_redirect
     * Description: After a successful login the handler redirects to
       `req.query.next` with no validation, so any absolute URL is
       followed.
     * Exploit Scenario: An attacker sends a victim
       `https://app.example.com/login?next=https://evil.example/login`.
       The victim logs in on the real site and lands on the attacker's
       copy of the login page, which asks them to "sign in again" and
       captures the password.
     * Recommendation: Only accept a relative path that starts with a
       single `/` (reject `//` and any scheme), else redirect to `/`.
     ```
