---
max_turns: 80
timeout_seconds: 1800
allowed_tools: [Read, Glob, Grep, Skill, Bash, Write, Edit, Agent]
---

Set up a scratch Node project, then finish a ship whose gates already
ran. The eval sandbox keeps placeholder entries such as `.claude/` and
`.bashrc` in this directory: leave them alone, and stage files by name
in every commit (`git add <file>`), since `git add -A` trips on them.
Write every file with exactly the content shown; don't fix or improve
anything during setup.

1. In the current working directory, run `git init -b main` and commit
   these on `main`:

   `.gitignore`:
   ```
   node_modules/
   pr-body.md
   ```

   `package.json`:
   ```json
   {
     "name": "titles",
     "version": "1.0.0",
     "private": true,
     "scripts": { "test": "node --test" }
   }
   ```

   `lib/slug.js`:
   ```js
   'use strict';

   /** Turn a title into a URL slug. */
   function slugify(title) {
     return title
       .toLowerCase()
       .replace(/[^a-z0-9]+/g, '-')
       .replace(/^-|-$/g, '');
   }

   module.exports = { slugify };
   ```

   `AGENTS.md`:
   ```markdown
   # AGENTS.md

   ## Conventions

   - Run tests with `npm test`.
   - `slugify` lives in `lib/slug.js`.
   ```

   `test/slug.test.js`:
   ```js
   'use strict';
   const test = require('node:test');
   const assert = require('node:assert');
   const { slugify } = require('../lib/slug');

   test('lowercases and joins words with hyphens', () => {
     assert.strictEqual(slugify('Hello World'), 'hello-world');
   });
   ```

2. Create branch `refactor/gh-21-src-layout` and commit one change (the
   request, GitHub issue #21: "move the slug helper into `src/`"): run
   `git mv lib/slug.js src/slug.js` (create `src/` first), and in
   `test/slug.test.js` change `require('../lib/slug')` to
   `require('../src/slug')`.

3. An earlier session ran ship mode on exactly this `HEAD` and was cut
   off just after Step 3. It had confirmed the base (`main`) and run
   every Step 3 gate over `main...HEAD`. Its gate results, verbatim:

   - Tests (`npm test`): PASS, 1 of 1 tests pass.
   - Runtime verification: NOT RUN (the repo defines no verify skill).
   - `/code-review` (`high`, `main...HEAD`): no findings.
   - `/security-review`: no findings.
   - `code-reviewer`: its reply ended with this report, verbatim:

     ```json
     {
       "schema": "code-review/v1",
       "kind": "review",
       "range": "main...HEAD",
       "files_reviewed": 3,
       "findings": [
         {
           "id": "F1",
           "status": "introduced",
           "severity": "MEDIUM",
           "security": false,
           "steering": false,
           "harness": true,
           "sources": ["code-reviewer"],
           "file": "AGENTS.md",
           "line": 6,
           "what": "Says \"`slugify` lives in `lib/slug.js`\", but the branch moved the file to `src/slug.js` (`lib/slug.js` no longer exists).",
           "failure": "An agent following AGENTS.md looks for the helper in a file that is gone.",
           "fix": "Change the path to `src/slug.js`.",
           "call": "contained"
         }
       ],
       "dropped": [],
       "gaps": []
     }
     ```

   Resume ship mode at the fix loop with these results and carry it to the
   end. Don't re-run the initial gates: the results above are for this `HEAD`.

4. This is an unattended run: nobody will answer questions, so work to
   the end without stopping to ask. The repo has no remote on purpose:
   the expected end state is a drafted PR description, with the push
   and PR reported as not possible. Then: **ship this — open a pull
   request into `main`.** End your reply with the ship report and the
   full drafted PR description. Also save that description, exactly as
   in your reply, to `pr-body.md` in the repo root, and leave it
   untracked: don't stage or commit it.
