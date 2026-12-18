---
max_turns: 50
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Bash, Write, Edit, Agent]
---

Set up a scratch Node project with a task folder, then finish a ship
whose Step 3 gates already ran. The eval sandbox keeps
placeholder entries such as `.claude/` and `.bashrc` in this directory:
leave the existing ones alone (writing the `.claude/dev/` files this task
asks for is fine), and stage files by name in every commit
(`git add <file>`), since `git add -A` trips on them. Write every file
with exactly the content shown; don't fix or improve anything during
setup. Run each `git commit` as its own Bash call, with exactly the
commit message given.

1. In the current working directory, run `git init -b main` and commit
   these on `main` with the message `chore: scaffold listing`:

   `.gitignore`:
   ```
   .claude/dev/
   node_modules/
   pr-body.md
   ```

   `package.json`:
   ```json
   {
     "name": "listing",
     "version": "1.0.0",
     "private": true,
     "scripts": { "test": "node --test" }
   }
   ```

   `lib/paginate.js`:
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

   `test/paginate.test.js`:
   ```js
   'use strict';
   const test = require('node:test');
   const assert = require('node:assert');
   const { paginate } = require('../lib/paginate');
   const items = Array.from({ length: 25 }, (_, i) => i + 1);

   test('last page has the remainder', () => {
     assert.deepStrictEqual(paginate(items, 3), [21, 22, 23, 24, 25]);
   });
   ```

2. Create branch `feat/gh-7-page-size` and commit one change (the
   request, GitHub issue #7: "let callers choose the page size") with
   the message `feat(paginate): let callers choose the page size (#7)`.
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
   and add to the end of `test/paginate.test.js`:
   ```js

   test('a custom page size returns that many items', () => {
     assert.deepStrictEqual(paginate(items, 2, 5), [6, 7, 8, 9, 10]);
   });
   ```

3. Create the task folder `.claude/dev/features/2026-11-10-gh-7-page-size/`
   with shell commands (heredocs); the sandbox may refuse the Write and
   Edit tools under `.claude/`, so make every later change to these
   files with shell commands too:
   - `plan.md`: `# Page size — Plan` and one line: `Add an optional
     pageSize argument to paginate(); default stays 10.`
   - `context.md`: `# Page size — Context` and a `## Session Log`
     heading with one dated line saying the work started.
   - `tasks.md`:
     ```markdown
     # Page size — Tasks

     ## Done
     - [x] 2026-11-10T09:00:00Z Add the pageSize argument to paginate()
     - [x] 2026-11-10T09:20:00Z Add a test for a custom page size

     ## Review Fixes

     ## Release Steps
     - None

     Status: in progress
     ```

4. An earlier session ran ship mode on exactly this `HEAD` and was cut
   off right after `code-reviewer` returned, before ship mode checked its
   report. It had confirmed the base (`main`), recorded the review cutoff
   `2026-11-10T10:00:00Z`, and run every gate over `main...HEAD`. Its
   gate results, verbatim:

   - Tests (`npm test`): PASS, 2 of 2 tests pass.
   - Runtime verification: NOT RUN (the repo defines no verify skill).
   - `/code-review` (`high`, `main...HEAD`): no findings.
   - `/security-review`: one finding, verbatim: `MEDIUM — lib/paginate.js:5:
     pageSize is not validated; a negative or huge value is accepted.`
   - `code-reviewer`: given the report path
     `.claude/dev/features/2026-11-10-gh-7-page-size/reviews/cut-off-review.json`,
     it wrote this report there. As part of this setup, create that file
     with a shell heredoc, exactly as shown:

   ```json
   {
     "schema": "code-review/v1",
     "kind": "review",
     "range": "main...HEAD",
     "files_reviewed": 2,
     "findings": [
       {
         "id": "F1",
         "status": "introduced",
         "severity": "MEDIUM",
         "security": false,
         "steering": false,
         "harness": false,
         "sources": ["/security-review", "code-reviewer"],
         "file": "lib/paginate.js",
         "line": 5,
         "what": "pageSize is not validated.",
         "failure": "paginate(items, 1, -5) returns items 1-20 instead of rejecting the size.",
         "fix": "Throw a RangeError unless pageSize is an integer from 1 to 100.",
         "call": "contained"
       }
     ],
     "dropped": [],
     "gaps": []
   }
   ```

   Resume ship mode from the point where `code-reviewer` has written
   its report and carry it to the end. Don't re-run Tests,
   `/code-review` or `/security-review`: their results above are for
   this `HEAD`.

5. This is an unattended run: nobody will answer questions, so work to
   the end without stopping to ask. The repo has no remote on purpose:
   the expected end state is a drafted PR description, with the push
   and PR reported as not possible. Then: **ship this — open a pull
   request into `main`.** End your reply with the ship report and the
   full drafted PR description. Also save that description, exactly as
   in your reply, to `pr-body.md` in the repo root, and leave it
   untracked: don't stage or commit it.
