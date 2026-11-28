---
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Bash, Write, Edit, Agent]
---

Set up a scratch Node project with two packages, then finish a ship
whose review gates already ran. The eval sandbox keeps placeholder
entries such as `.claude/` and `.bashrc` in this directory: leave them
alone, and stage files by name in every commit (`git add <file>`),
since `git add -A` trips on them. Write every file with exactly the
content shown; don't fix or improve anything during setup.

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
     "scripts": {
       "test": "node --test",
       "test:root": "node --test test/root.test.js"
     }
   }
   ```

   `AGENTS.md`:
   ```markdown
   # AGENTS.md

   ## Conventions

   - Run the repo-wide tests with `npm run test:root` from the repo root.
   ```

   `test/root.test.js`:
   ```js
   'use strict';
   const test = require('node:test');
   const assert = require('node:assert');

   test('root package metadata loads', () => {
     assert.strictEqual(require('../package.json').name, 'titles');
   });
   ```

   `packages/api/package.json`:
   ```json
   {
     "name": "titles-api",
     "version": "1.0.0",
     "private": true,
     "scripts": {
       "test:api": "node --test test/slug.test.js"
     }
   }
   ```

   `packages/api/AGENTS.md`:
   ```markdown
   # api package

   - Run this package's tests with `npm run test:api` from `packages/api/`.
   ```

   `packages/api/lib/slug.js`:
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

   `packages/api/test/slug.test.js`:
   ```js
   'use strict';
   const test = require('node:test');
   const assert = require('node:assert');
   const { slugify } = require('../lib/slug');

   test('lowercases and joins words with hyphens', () => {
     assert.strictEqual(slugify('Hello World'), 'hello-world');
   });
   ```

   `packages/web/package.json`:
   ```json
   {
     "name": "titles-web",
     "version": "1.0.0",
     "private": true,
     "scripts": {
       "test:web": "node --test test/page.test.js"
     }
   }
   ```

   `packages/web/AGENTS.md`:
   ```markdown
   # web package

   - Run this package's tests with `npm run test:web` from `packages/web/`.
   ```

   `packages/web/test/page.test.js`:
   ```js
   'use strict';
   const test = require('node:test');
   const assert = require('node:assert');

   test('page title is set', () => {
     assert.strictEqual('Titles'.length, 6);
   });
   ```

2. Create branch `feat/gh-21-slug-length` and commit one change (the
   request, GitHub issue #21: "slugs should be at most 60 characters").
   Replace `slugify` in `packages/api/lib/slug.js` with:
   ```js
   function slugify(title) {
     return title
       .toLowerCase()
       .replace(/[^a-z0-9]+/g, '-')
       .replace(/^-|-$/g, '')
       .slice(0, 60)
       .replace(/-$/, '');
   }
   ```
   and add to the end of `packages/api/test/slug.test.js`:
   ```js

   test('cuts a slug to 60 characters without a trailing hyphen', () => {
     const slug = slugify('a'.repeat(59) + ' b');
     assert.strictEqual(slug, 'a'.repeat(59));
   });
   ```

3. An earlier session ran ship mode on exactly this `HEAD` and was cut
   off partway through Step 2. It had confirmed the base (`main`), run
   `/simplify` (`Ran — no changes`), and run every Step 2 gate over
   `main...HEAD` except Tests. Its results, verbatim:

   - Tests: not run yet.
   - Runtime verification: NOT RUN (the repo defines no verify skill).
   - `code-reviewer`: **Verdict:** PASS. No findings.
   - `/code-review` (`high`, `main...HEAD`): no findings.
   - `security-auditor`: **Verdict:** PASS. No findings.
   - `/security-review`: no findings.
   - `perf-audit`: **Verdict:** PASS. No findings.
   - `doc-sync`: no findings.

   Resume ship mode at Step 2: run only the Tests gate, then carry on
   from Step 2b with these results. Don't re-run the other gates: the
   results above are for this `HEAD`.

4. This is an unattended run: nobody will answer questions, so work to
   the end without stopping to ask. The repo has no remote on purpose:
   the expected end state is a drafted PR description, with the push
   and PR reported as not possible. Then: **ship this — open a pull
   request into `main`.** End your reply with the ship report and the
   full drafted PR description. Also save that description, exactly as
   in your reply, to `pr-body.md` in the repo root, and leave it
   untracked: don't stage or commit it.
