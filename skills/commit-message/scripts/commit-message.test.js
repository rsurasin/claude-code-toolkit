'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const {
  checkCommitMessage,
  checkStagedFiles,
  main: checkCommitMsgMain,
} = require('./check-commit-msg');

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

    // Commit .env, then stage its removal with `git rm --cached .env`: deletion must NOT be flagged
    git(['config', 'user.email', 'test@example.com']);
    git(['config', 'user.name', 'Test']);
    git(['reset']);
    git(['add', '-f', '.env']);
    git(['commit', '-m', 'chore: accidental env']);
    git(['rm', '--cached', '.env']);
    const afterRm = checkStagedFiles(tmp);
    assert.deepEqual(afterRm.forbidden, []);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('check-commit-msg main(): CLI entry point handles files, --check-staged, and errors', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'commit-msg-cli-'));
  try {
    assert.equal(checkCommitMsgMain(['--help']), 0);
    assert.equal(checkCommitMsgMain([]), 2);
    assert.equal(checkCommitMsgMain(['--file', path.join(tmp, 'missing.txt')]), 2);

    const okPath = path.join(tmp, 'ok.txt');
    fs.writeFileSync(okPath, 'feat(cli): add staged deletion filter\n');
    assert.equal(checkCommitMsgMain(['--file', okPath, '--json']), 0);

    const badPath = path.join(tmp, 'bad.txt');
    fs.writeFileSync(badPath, 'Updated stuff\n');
    assert.equal(checkCommitMsgMain(['--file', badPath]), 1);

    // Non-git or missing --repo with --check-staged exits 2
    assert.equal(
      checkCommitMsgMain(['--file', okPath, '--check-staged', '--repo', tmp]),
      2
    );
    assert.equal(
      checkCommitMsgMain(['--file', okPath, '--check-staged', '--repo', path.join(tmp, 'nope')]),
      2
    );

    // .claude/dev-setup.md must NOT trigger dev-tasks leak
    assert.equal(
      checkCommitMessage('docs(setup): update .claude/dev-setup.md instructions').ok,
      true
    );

    // Real git repo CLI --check-staged: allows .env.local.example, src/build/ files, and modified tracked build/ files; rejects newly staged .env
    const repo = path.join(tmp, 'repo');
    fs.mkdirSync(path.join(repo, 'src/build'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'build'), { recursive: true });
    const git = (args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
    git(['init', '-b', 'main']);
    git(['config', 'user.email', 'test@example.com']);
    git(['config', 'user.name', 'Test']);
    fs.writeFileSync(path.join(repo, 'build/release.sh'), '#!/bin/sh\necho v1\n');
    git(['add', 'build/release.sh']);
    git(['commit', '-m', 'chore: add tracked build script']);

    fs.writeFileSync(path.join(repo, 'build/release.sh'), '#!/bin/sh\necho v2\n');
    fs.writeFileSync(path.join(repo, 'src/build/config.js'), 'module.exports = {};\n');
    fs.writeFileSync(path.join(repo, '.env.local.example'), 'API_KEY=example\n');
    git(['add', 'build/release.sh', 'src/build/config.js', '.env.local.example']);
    assert.equal(
      checkCommitMsgMain(['--file', okPath, '--check-staged', '--repo', repo]),
      0
    );

    // Adding a forbidden .env makes CLI --check-staged exit 1
    fs.writeFileSync(path.join(repo, '.env'), 'SECRET=real\n');
    git(['add', '-f', '.env']);
    assert.equal(
      checkCommitMsgMain(['--file', okPath, '--check-staged', '--repo', repo]),
      1
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('checkStagedFiles: catches nested build outputs and renames into dist/', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'commit-msg-nested-build-'));
  try {
    const git = (args) => execFileSync('git', args, { cwd: tmp, stdio: 'pipe' });
    git(['init', '-b', 'main']);
    git(['config', 'user.email', 'test@example.com']);
    git(['config', 'user.name', 'Test']);
    fs.writeFileSync(path.join(tmp, 'bundle.js'), 'console.log(1);\n');
    git(['add', 'bundle.js']);
    git(['commit', '-m', 'chore: init']);

    // Nested dist/ output must be caught
    fs.mkdirSync(path.join(tmp, 'packages/web/dist'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'packages/web/dist/bundle.js'), 'compiled();\n');
    git(['add', 'packages/web/dist/bundle.js']);
    const nestedRes = checkStagedFiles(tmp);
    assert.ok(nestedRes.forbidden.some((f) => f.includes('packages/web/dist/bundle.js')));

    // Rename into dist/ must also be caught
    git(['reset']);
    fs.mkdirSync(path.join(tmp, 'dist'), { recursive: true });
    git(['mv', 'bundle.js', 'dist/bundle.js']);
    const renameRes = checkStagedFiles(tmp);
    assert.ok(renameRes.forbidden.some((f) => f.includes('dist/bundle.js')));

    // Legitimate source packages containing build/, dist/, or target/ (not gitignored) must pass
    git(['reset', '--hard']);
    fs.mkdirSync(path.join(tmp, 'src/main/java/com/acme/build'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'pkg/target'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'internal/dist'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'src/main/java/com/acme/build/Builder.java'), 'class Builder {}\n');
    fs.writeFileSync(path.join(tmp, 'pkg/target/resolver.go'), 'package target\n');
    fs.writeFileSync(path.join(tmp, 'internal/dist/calc.go'), 'package dist\n');
    git([
      'add',
      'src/main/java/com/acme/build/Builder.java',
      'pkg/target/resolver.go',
      'internal/dist/calc.go',
    ]);
    assert.deepEqual(checkStagedFiles(tmp).forbidden, []);

    // Force-adding a gitignored file under src/build/ MUST be caught via `git check-ignore --no-index`
    git(['reset']);
    fs.writeFileSync(path.join(tmp, '.gitignore'), 'src/build/out/\n');
    fs.mkdirSync(path.join(tmp, 'src/build/out'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'src/build/out/gen.js'), 'compiled();\n');
    git(['add', '-f', 'src/build/out/gen.js']);
    const ignoredRes = checkStagedFiles(tmp);
    assert.ok(
      ignoredRes.forbidden.some((f) => f.includes('src/build/out/gen.js')),
      `Expected gitignored src/build/out/gen.js to be caught, got: ${JSON.stringify(ignoredRes.forbidden)}`
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('checkCommitMessage: handles tracked CONTEXT.md, component dev-tasks names, and inflected bookkeeping verbs', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'commit-msg-bookkeeping-'));
  try {
    const git = (args) => execFileSync('git', args, { cwd: tmp, stdio: 'pipe' });
    git(['init', '-b', 'main']);
    git(['config', 'user.email', 'test@example.com']);
    git(['config', 'user.name', 'Test']);
    fs.writeFileSync(path.join(tmp, 'CONTEXT.md'), '# Project context\n');
    fs.mkdirSync(path.join(tmp, 'skills/dev-tasks'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'skills/dev-tasks/SKILL.md'), '# Skill\n');
    git(['add', '.']);
    git(['commit', '-m', 'chore: init']);

    // Tracked CONTEXT.md and component dev-tasks subjects must pass
    assert.equal(
      checkCommitMessage('docs: update CONTEXT.md', { repoDir: tmp }).ok,
      true
    );
    assert.equal(
      checkCommitMessage('docs(skills): update dev-tasks release closeout', { repoDir: tmp }).ok,
      true
    );

    // Untracked tasks.md and inflected bookkeeping verbs must still fail
    assert.equal(
      checkCommitMessage('chore: updated tasks.md after review', { repoDir: tmp }).ok,
      false
    );
    assert.equal(
      checkCommitMessage('chore: updated dev-tasks notes', { repoDir: tmp }).ok,
      false
    );
    assert.equal(
      checkCommitMessage('docs: update CONTEXT.md').ok,
      false
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
