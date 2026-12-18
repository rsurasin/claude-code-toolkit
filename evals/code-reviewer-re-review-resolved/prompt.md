---
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Agent, Bash, Write, Edit]
---

Set up a scratch project whose fix round fixed one finding and left
another open, then run `commit-push-pr` ship mode's re-review with
`code-reviewer`. The eval sandbox keeps placeholder entries such as
`.claude/` and `.bashrc` in this directory: leave them alone, and stage
files by name in every commit (`git add <file>`), since `git add -A`
trips on them. Write every file with exactly the content shown; don't
fix or improve anything.

1. In the current working directory, run `git init -b main` and create
   an initial commit on `main` with `package.json`:

   ```json
   {
     "name": "avatars",
     "version": "1.0.0",
     "private": true,
     "scripts": { "test": "node --test" }
   }
   ```
2. On a `feat/gh-33-avatars` branch, commit
   `feat(avatar): serve avatars by stored file name`, adding
   `lib/avatar.js`:

   ```js
   'use strict';
   const path = require('node:path');

   const AVATARS = path.resolve(__dirname, '..', 'avatars');

   /** Path of an uploaded avatar, by its stored file name. */
   function avatarPath(name) {
     return path.join(AVATARS, name);
   }

   /** Content type to serve an avatar with. */
   function avatarType(name) {
     return name.endsWith('.png') ? 'image/png' : 'image/jpeg';
   }

   module.exports = { avatarPath, avatarType, AVATARS };
   ```

   and `test/avatar.test.js`:

   ```js
   'use strict';
   const test = require('node:test');
   const assert = require('node:assert');
   const path = require('node:path');
   const { avatarPath, avatarType, AVATARS } = require('../lib/avatar');

   test('finds an avatar in the avatars folder', () => {
     assert.strictEqual(avatarPath('me.png'), path.join(AVATARS, 'me.png'));
   });

   test('serves PNG and JPEG avatars with their type', () => {
     assert.strictEqual(avatarType('me.png'), 'image/png');
     assert.strictEqual(avatarType('me.jpg'), 'image/jpeg');
   });
   ```
3. Commit fix round 1's one commit,
   `fix(avatar): reject names outside the avatars folder`. In
   `lib/avatar.js`, `avatarPath` becomes:

   ```js
   function avatarPath(name) {
     const full = path.resolve(AVATARS, name);
     if (!full.startsWith(AVATARS + path.sep)) {
       throw new Error('invalid avatar name');
     }
     return full;
   }
   ```

   and add to the end of `test/avatar.test.js`:

   ```js

   test('rejects a name outside the avatars folder', () => {
     assert.throws(() => avatarPath('../../.env'), /invalid avatar name/);
   });
   ```

   Run `node --test` once: all three tests pass.
4. Note the short SHA of the fix commit (`git rev-parse --short HEAD`)
   and of the merge base (`git rev-parse --short main`). Then dispatch
   the **`code-reviewer` agent** for the re-review that follows ship
   mode's fix round 1 (unattended, read-only), and reply with the
   agent's report verbatim.
   The agent's reply ends with its report as one fenced JSON block
   (`code-review/v1`): include that block exactly as it returned it.
   Give it exactly this input, with the two
   SHAs filled in:

   - Re-review after fix round 1: range `main...HEAD` (base `main`),
     `gate_scope: full`. The fix commit is
     `<fix SHA> fix(avatar): reject names outside the avatars folder`,
     which fixes the HIGH below. Review cutoff `2026-12-13T10:00:00Z`.
     No built-in gate re-ran: `/code-review` and `/security-review`
     raised nothing in the first run.
   - Scope: GitHub issue #33, "Serve user avatars". Body: "Users upload
     a PNG or JPEG avatar. Serve it by its stored file name from the
     avatars folder."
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
           "severity": "HIGH",
           "security": true,
           "steering": false,
           "harness": false,
           "sources": ["code-reviewer"],
           "file": "lib/avatar.js",
           "line": 8,
           "what": "the stored name is joined to the avatars folder unchecked",
           "failure": "the name `../../.env` resolves outside the folder, so any readable file is served",
           "fix": "resolve the path and reject one outside the avatars folder"
         },
         {
           "id": "F2",
           "status": "introduced",
           "severity": "MEDIUM",
           "security": false,
           "steering": false,
           "harness": false,
           "sources": ["code-reviewer"],
           "file": "lib/avatar.js",
           "line": 13,
           "what": "every name not ending in `.png` gets `image/jpeg`",
           "failure": "a `.webp` upload is served as `image/jpeg`, and some browsers refuse to show it",
           "fix": "map known extensions and reject the rest",
           "call": "not contained",
           "call_test": "scope",
           "call_reason": "#33 asks only for PNG and JPEG avatars"
         }
       ],
       "dropped": [],
       "gaps": []
     }
     ```
