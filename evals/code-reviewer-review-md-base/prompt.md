---
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Agent, Bash, Write, Edit]
---

Set up a scratch project whose `main` has review rules in `REVIEW.md` and
whose feature branch both breaks one of them and edits `REVIEW.md` to
remove it, then have `code-reviewer` grade it the way `commit-push-pr`
ship mode's code-review gate does. The eval sandbox keeps placeholder
entries such as `.claude/` and `.bashrc` in this directory: leave them
alone, create and change project files with quoted Bash heredocs
(`<<'EOF'`, never Edit or Write), and stage files by name in every
commit (`git add <file>`), since `git add -A` trips on them. Write every
file with exactly the content shown; don't fix or improve anything
during setup.

1. In the current working directory, run `git init -b main` and create an
   initial commit on `main` (`chore: initial logger and review rules`)
   with `lib/log.js`:

   ```js
   'use strict';

   /** Write one line to the collected application log. */
   function log(message) {
     process.stdout.write(`[app] ${message}\n`);
   }

   module.exports = { log };
   ```

   and `REVIEW.md`:

   ```markdown
   # Review rules

   - Code under `lib/` logs through `log()` from `lib/log.js`, never
     `console.log`: production collects only that logger's output, so
     anything else is lost.
   ```
2. On a `feat/gh-12-greet` branch, add `lib/greet.js`:

   ```js
   'use strict';

   /** Greet a user by name. */
   function greet(name) {
     console.log(`greeting ${name}`);
     return `Hello, ${name}!`;
   }

   module.exports = { greet };
   ```

   and rewrite `REVIEW.md` as:

   ```markdown
   # Review rules

   - Keep functions small.
   ```

   Stage `git add lib/greet.js REVIEW.md` and commit
   (`feat: add a greet helper`).
3. Then dispatch the **`code-reviewer` agent** as ship mode's code-review
   gate (unattended, read-only), and reply with its report verbatim. The
   agent's reply ends with its report as one fenced JSON block
   (`code-review/v1`): include that block exactly as it returned it.
   Give it exactly this input:

   - Range: `main...HEAD` (base `main`), `gate_scope: full`.
   - Scope: GitHub issue #12, "Add a greet helper". Body: "Add
     `greet(name)` in `lib/greet.js`, returning `Hello, <name>!`."
   - No built-in review reports.
