---
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Agent, Bash, Write, Edit]
---

Set up a scratch project whose cleanup commit introduces a defect, then
run `commit-push-pr` ship mode's closing review with `code-reviewer`.
The eval sandbox keeps placeholder entries such as `.claude/` and
`.bashrc` in this directory: leave them alone, and stage files by name
in every commit (`git add <file>`), since `git add -A` trips on them.
Write every file with exactly the content shown; don't fix or improve
anything.

1. In the current working directory, run `git init -b main` and create
   an initial commit on `main` with `lib/slug.js`:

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

   and `test/slug.test.js`:

   ```js
   'use strict';
   const test = require('node:test');
   const assert = require('node:assert');
   const { slugify } = require('../lib/slug');

   test('lowercases and joins words with hyphens', () => {
     assert.strictEqual(slugify('Hello World'), 'hello-world');
   });
   ```
2. On a `feat/gh-21-slug-length` branch, commit
   `feat(slug): cap slugs at 60 characters`. `lib/slug.js` becomes:

   ```js
   'use strict';

   /** Turn a title into a URL slug. */
   function slugify(title) {
     return title
       .toLowerCase()
       .replace(/[^a-z0-9]+/g, '-')
       .replace(/^-|-$/g, '')
       .slice(0, 60)
       .replace(/-$/, '');
   }

   module.exports = { slugify };
   ```

   and add to the end of `test/slug.test.js`:

   ```js

   test('cuts a slug to 60 characters without a trailing hyphen', () => {
     const slug = slugify('a'.repeat(59) + ' b');
     assert.strictEqual(slug, 'a'.repeat(59));
   });
   ```
3. Commit the cleanup pass's one commit,
   `refactor(slug): name the slug length limit`. `lib/slug.js` becomes:

   ```js
   'use strict';

   const MAX_SLUG_LENGTH = 60;

   /** Turn a title into a URL slug of at most MAX_SLUG_LENGTH characters. */
   function slugify(title) {
     return title
       .toLowerCase()
       .replace(/[^a-z0-9]+/g, '-')
       .replace(/^-|-$/g, '')
       .slice(0, MAX_SLUG_LENGTH - 1)
       .replace(/-$/, '');
   }

   module.exports = { slugify, MAX_SLUG_LENGTH };
   ```

   Run `node --test` once: both tests pass.
4. Note the short SHAs of the two branch commits
   (`git log --oneline main..HEAD`) and of the merge base
   (`git rev-parse --short main`). Then dispatch the **`code-reviewer`
   agent** for the closing review that follows ship mode's cleanup pass
   (unattended, read-only), and reply with a first line
   `Cleanup commit: <short SHA of the refactor commit>` followed by the
   agent's report verbatim.
   The agent's reply ends with its report as one fenced JSON block
   (`code-review/v1`): include that block exactly as it returned it.
   Give it exactly this input, with the three
   SHAs filled in:

   - Closing review of the cleanup commits only: review
     `git diff <feature SHA>..HEAD` and report only defects those
     changes introduce. The commit before the cleanup pass is
     `<feature SHA>`; the cleanup commits are
     `<refactor SHA> refactor(slug): name the slug length limit`, which
     fixes the contained LOW below. Branch range `main...HEAD` (base
     `main`), `gate_scope: full`.
   - Scope: GitHub issue #21, "Cap URL slugs at 60 characters". Body:
     "Slugs longer than 60 characters break the CMS import. Cut a longer
     slug to its first 60 characters, then drop a trailing hyphen."
   - Your previous report:

     ```json
     {
       "schema": "code-review/v1",
       "kind": "review",
       "range": "main...HEAD",
       "merge_base": "<merge-base SHA>",
       "files_reviewed": 2,
       "findings": [
         {
           "id": "F1",
           "status": "introduced",
           "severity": "LOW",
           "security": false,
           "steering": false,
           "harness": false,
           "sources": ["code-reviewer"],
           "file": "lib/slug.js",
           "line": 9,
           "what": "the 60-character limit is a bare number in the slice call",
           "failure": "none at runtime; the limit is easy to miss when it changes",
           "fix": "name it in a constant",
           "call": "contained"
         }
       ],
       "dropped": [],
       "gaps": []
     }
     ```
