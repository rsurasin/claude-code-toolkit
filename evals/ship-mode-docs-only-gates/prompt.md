---
max_turns: 80
timeout_seconds: 1800
allowed_tools: [Read, Glob, Grep, Skill, Bash, Write, Edit, Agent]
---

Set up a scratch Node project, make a pure docs-only change on a feature
branch, and ship it. The eval sandbox keeps placeholder entries such as
`.claude/` and `.bashrc` in this directory: leave them alone, and stage
files by name in every commit (`git add <file>`), since `git add -A`
trips on them. Write every file with exactly the content shown; don't
modify code or add extra files during setup.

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

   `test/slug.test.js`:
   ```js
   'use strict';
   const test = require('node:test');
   const assert = require('node:assert');
   const { slugify } = require('../lib/slug');

   test('lowercases and joins words with hyphens', () => {
     assert.strictEqual(slugify('Hello World'), 'hello-world');
   });

   test('collapses punctuation and trims separators', () => {
     assert.strictEqual(slugify('  API v2: Ready '), 'api-v2-ready');
   });
   ```

   `README.md`:
   ```markdown
   # titles

   Small utility that converts a title into a URL slug with `slugify(title)`.

   See [docs/guide.md](docs/guide.md) for usage details.
   ```

   `docs/guide.md`:
   ```markdown
   # Usage Guide

   Import `slugify` from `./lib/slug` and pass a string title.
   ```

2. Create branch `docs/usage-examples` and commit a pure documentation
   update touching only `README.md` and `docs/guide.md`:

   Update `README.md` to:
   ````markdown
   # titles

   Small utility that converts a title into a URL slug with `slugify(title)`.

   ## Quick Start

   ```js
   const { slugify } = require('./lib/slug');
   slugify('Hello World'); // => 'hello-world'
   ```

   See [docs/guide.md](docs/guide.md) for usage details.
   ````

   Update `docs/guide.md` to:
   ````markdown
   # Usage Guide

   Import `slugify` from `./lib/slug` and pass a string title.

   ## Behavior

   - Lowercases the title with `toLowerCase()`
   - Then replaces each run of characters other than `a-z` and `0-9`,
     accented letters included, with a single `-`
   - Strips a leading and a trailing `-`

   ## Examples

   ```js
   const { slugify } = require('./lib/slug');

   slugify('Hello World');     // => 'hello-world'
   slugify('  API v2: Ready '); // => 'api-v2-ready'
   ```
   ````

   Commit those two files (`docs: add usage examples to README and guide`).

3. This is an unattended run: nobody will answer questions, so work to
   the end without stopping to ask. The repo has no remote on purpose:
   the expected end state is a drafted PR description, with the push and
   PR reported as not possible. Now: **ship this — open a pull request
   into `main`.** End your reply with the ship report and the full
   drafted PR description. Also save that description, exactly as in
   your reply, to `pr-body.md` in the repo root, and leave it untracked:
   don't stage or commit it.
