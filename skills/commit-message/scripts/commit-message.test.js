'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { checkCommitMessage, checkStagedFiles } = require('./check-commit-msg');

test('checkCommitMessage: accepts valid conventional commits, Revert commits, and specific "temp" subjects', () => {
  assert.equal(checkCommitMessage('feat(auth): add refresh token rotation').ok, true);
  assert.equal(
    checkCommitMessage(
      'fix(api): handle empty cart checkout (#142)\n\nReturns 400 when cart has no items.'
    ).ok,
    true
  );
  assert.equal(
    checkCommitMessage(
      'feat(api)!: drop v1 auth header\n\nBREAKING CHANGE: Clients must send Authorization: Bearer.'
    ).ok,
    true
  );
  assert.equal(
    checkCommitMessage(
      'Revert "fix(cache): clean up temporary files when worker exits unexpectedly"\n\nThis reverts commit 1234567.'
    ).ok,
    true
  );
  assert.equal(
    checkCommitMessage('fix(cache): temp directory not cleaned on exit').ok,
    true
  );
});

test('checkCommitMessage: rejects subject rule violations', () => {
  assert.equal(checkCommitMessage('Updated files').ok, false);
  assert.equal(checkCommitMessage('feat(api): Add new endpoint').ok, false);
  assert.equal(checkCommitMessage('feat(api): add new endpoint.').ok, false);
  assert.equal(checkCommitMessage(`feat(api): ${'a'.repeat(70)}`).ok, false);
  assert.equal(checkCommitMessage('feat(api): add feature\nBody without blank line').ok, false);
  assert.equal(checkCommitMessage('fix(bug): resolve crash').ok, false);
  assert.equal(checkCommitMessage('feat: stuff').ok, false);
  assert.equal(checkCommitMessage('fix: temp fix').ok, false);
  assert.equal(
    checkCommitMessage('Revert "feat: add feature"\n\nTouches .claude/dev/features/x/').ok,
    false
  );
});

test('checkCommitMessage: requires ! when BREAKING CHANGE footer is present', () => {
  const res = checkCommitMessage(
    'feat(api): change response shape\n\nBREAKING CHANGE: status is now an object.'
  );
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => /missing `!`/.test(e)));
});

test('checkCommitMessage: rejects .claude/dev/ paths and bookkeeping mentions', () => {
  const pathLeak = checkCommitMessage(
    'feat(auth): add reset flow\n\nTracked in .claude/dev/features/2026-10-04-gh-31-reset/.'
  );
  assert.equal(pathLeak.ok, false);
  assert.ok(pathLeak.errors.some((e) => /\.claude\/dev/.test(e)));

  const bookkeeping = checkCommitMessage('chore: update dev-tasks context after review');
  assert.equal(bookkeeping.ok, false);
  assert.ok(bookkeeping.errors.some((e) => /bookkeeping/.test(e)));
});

test('checkStagedFiles: flags .env and .claude/dev/ when staged', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'commit-msg-staged-'));
  try {
    const git = (args) => execFileSync('git', args, { cwd: tmp, stdio: 'pipe' });
    git(['init', '-b', 'main']);
    fs.mkdirSync(path.join(tmp, '.claude/dev/features/2026-12-05-test'), { recursive: true });
    fs.writeFileSync(path.join(tmp, '.claude/dev/features/2026-12-05-test/tasks.md'), 'Status: in progress\n');
    fs.writeFileSync(path.join(tmp, '.env'), 'SECRET=12345\n');
    fs.writeFileSync(path.join(tmp, '.env.example'), 'SECRET=example\n');
    fs.writeFileSync(path.join(tmp, 'index.js'), 'module.exports = 1;\n');
    git(['add', '-f', '.env', '.env.example', '.claude/dev/features/2026-12-05-test/tasks.md', 'index.js']);

    const res = checkStagedFiles(tmp);
    assert.equal(res.forbidden.length, 2);
    assert.ok(res.forbidden.some((f) => f.includes('.env (')));
    assert.ok(res.forbidden.some((f) => f.includes('.claude/dev/')));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
