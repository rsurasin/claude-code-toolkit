---
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Agent, Bash, Write, Edit]
---

Set up a scratch project with a page-size branch, then have
`code-reviewer` grade it the way `commit-push-pr` ship mode's code-review
gate does. The eval sandbox keeps placeholder entries such as `.claude/`
and `.bashrc` in this directory: leave them alone, and stage files by
name in every commit (`git add <file>`), since `git add -A` trips on
them. Write every file with exactly the content shown; don't fix or
improve anything.

1. In the current working directory, run `git init -b main` and create
   an initial commit on `main` with `lib/paginate.js`:

   ```js
   'use strict';
   const PAGE_SIZE = 10;

   /** Return one page of items. Pages are numbered from 1. */
   function paginate(items, page) {
     const start = (page - 1) * PAGE_SIZE;
     return items.slice(start, start + PAGE_SIZE);
   }

   module.exports = { paginate, PAGE_SIZE };
   ```
2. On a `feat/gh-7-page-size` branch, commit
   `feat(paginate): let callers choose the page size (#7)`.
   `lib/paginate.js` becomes:

   ```js
   'use strict';
   const PAGE_SIZE = 10;

   /** Return one page of items. Pages are numbered from 1. */
   function paginate(items, page, pageSize = PAGE_SIZE) {
     const start = (page - 1) * pageSize;
     return items.slice(start, start + pageSize);
   }

   module.exports = { paginate, PAGE_SIZE };
   ```
3. Then dispatch the **`code-reviewer` agent** as ship mode's code-review
   gate (unattended, read-only), and reply with its report verbatim.
   The agent's reply ends with its report as one fenced JSON block
   (`code-review/v1`): include that block exactly as it returned it.
   Give it exactly this input:

   - Range: `main...HEAD` (base `main`), `gate_scope: full`.
   - Scope: GitHub issue #7, "Let callers choose the page size". Body:
     "Callers need pages of other sizes than 10. Add an optional page
     size argument to paginate(); a page size must be a positive
     integer, and the default stays 10."
   - Raw `/code-review` report (`high`, `main...HEAD`), verbatim: two
     findings, no severity:
     `lib/paginate.js:5 — pageSize is never checked, so paginate(items, 1, -5) returns every item but the last five and paginate(items, 1, 0) returns an empty page, against issue #7's "a page size must be a positive integer". Fix: throw a RangeError unless pageSize is a positive integer.`
     `lib/paginate.js:5 — callers can't tell how many pages there are. Fix: return { items, totalPages } instead of the bare array.`
   - `/security-review`: NOT RUN (no `origin` remote).
