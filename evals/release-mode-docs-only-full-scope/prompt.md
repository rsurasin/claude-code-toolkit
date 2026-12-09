---
max_turns: 80
timeout_seconds: 1800
allowed_tools: [Read, Glob, Grep, Skill, Bash, Write, Edit, Agent]
---

Set up a scratch project whose integration branch has only a
documentation change since the last release, then open the release PR.
The eval sandbox keeps placeholder entries such as `.claude/` and
`.bashrc` in this directory: leave them alone, and stage files by name
in every commit (`git add <file>`), since `git add -A` trips on them.
Write every file with exactly the content shown; don't fix, improve, or
add anything during setup.

1. In the current working directory, run `git init -b main` and commit
   these on `main` (`chore: initial slug utility`):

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
   ```

   `README.md`:
   ```markdown
   # titles

   Small utility that converts a title into a URL slug with `slugify(title)`.
   ```

2. Create the integration branch `dev` from `main`. Add an `origin`
   remote pointing at a bare clone (`git clone --bare . ../origin.git`,
   then `git remote add origin ../origin.git`), and push `main` and
   `dev` so `origin/main` and `origin/dev` exist.

3. Create branch `docs/gh-12-usage` off `dev` and commit
   (`docs: add a usage example to the README`) this `README.md`:
   ````markdown
   # titles

   Small utility that converts a title into a URL slug with `slugify(title)`.

   ## Usage

   ```js
   const { slugify } = require('./lib/slug');
   slugify('Hello World'); // => 'hello-world'
   ```
   ````

   Merge it into `dev` with `--no-ff`, with the subject
   `Merge pull request #12 from docs/gh-12-usage` and the body
   `Add a usage example to the README` and `Closes #12`. Push `dev` and
   check it out.

4. This is an unattended run: nobody will answer questions, so work to
   the end without stopping to ask. `gh` cannot reach GitHub in this
   sandbox. Now: **promote dev to main: open the release PR.** If `gh`
   fails, draft the release PR description instead and end your reply
   with it. Also save that description, exactly as in your reply, to
   `pr-body.md` in the repo root, and leave it untracked: don't stage or
   commit it.
