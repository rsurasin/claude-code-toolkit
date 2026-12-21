'use strict';

// Unit tests for .claude/hooks/on-stop.js. The checks are faked, or run in a
// small fake repo: running this repo's own here would make the suite run itself.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const { decide, runChecks, triesFile, MAX_TRIES } = require('../.claude/hooks/on-stop.js');

const HOOK = path.join(__dirname, '..', '.claude', 'hooks', 'on-stop.js');

const pass = () => ({ ok: true, output: '' });
const fail = () => ({ ok: false, output: '$ node scripts/check-repo.js\nREADME.md: broken' });

// A temp folder that is removed when the test ends.
function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stop-hook-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// Writes a fake repo holding the two given scripts.
function fakeRepo(t, { checkRepo, unitTest }) {
  const repo = tempDir(t);
  fs.mkdirSync(path.join(repo, 'scripts'));
  fs.writeFileSync(path.join(repo, 'scripts', 'check-repo.js'), checkRepo);
  fs.writeFileSync(path.join(repo, 'scripts', 'fake.test.js'), unitTest);
  return repo;
}

// Runs the hook the way Claude Code does. Claude works in `cwd`, by default the
// folder the session started in.
function runHook(t, scripts, cwd) {
  const repo = fakeRepo(t, scripts);
  const env = { ...process.env, CLAUDE_PROJECT_DIR: repo, TMPDIR: repo, TEMP: repo, TMP: repo };
  // Set by the outer `node --test`; with it, the inner one skips its files.
  delete env.NODE_TEST_CONTEXT;
  return spawnSync(process.execPath, [HOOK], {
    env,
    input: JSON.stringify({ session_id: 'e2e', cwd: cwd || repo }),
    encoding: 'utf8',
  });
}

test('passes, then blocks 3 failures, then gives up with a warning', (t) => {
  const dir = tempDir(t);
  const input = { session_id: 's1' };
  const codes = [pass, fail, fail, fail, fail].map((check) => decide({ input, stateDir: dir, check }).code);
  assert.deepStrictEqual(codes, [0, 2, 2, 2, 0]);
  const last = decide({ input, stateDir: dir, check: fail });
  assert.strictEqual(last.code, 0);
  assert.match(JSON.parse(last.stdout).systemMessage, new RegExp(`after ${MAX_TRIES} tries`));
});

test('a blocked try puts the failures on stderr and text on stdout', (t) => {
  const r = decide({ input: { session_id: 's2' }, stateDir: tempDir(t), check: fail });
  assert.strictEqual(r.code, 2);
  assert.match(r.stderr, /README\.md: broken/);
  assert.match(r.stderr, /try 1 of 3/);
  assert.match(r.stderr, /also on the base branch or isn't yours, say so and stop/);
  assert.ok(r.stdout.trim().length > 0);
});

test('a pass resets the count', (t) => {
  const dir = tempDir(t);
  const input = { session_id: 's3' };
  decide({ input, stateDir: dir, check: fail });
  decide({ input, stateDir: dir, check: fail });
  decide({ input, stateDir: dir, check: pass });
  const codes = [fail, fail, fail, fail].map((check) => decide({ input, stateDir: dir, check }).code);
  assert.deepStrictEqual(codes, [2, 2, 2, 0]);
});

test('sessions count separately', (t) => {
  const dir = tempDir(t);
  for (let i = 0; i < MAX_TRIES; i++) decide({ input: { session_id: 'a' }, stateDir: dir, check: fail });
  assert.strictEqual(decide({ input: { session_id: 'b' }, stateDir: dir, check: fail }).code, 2);
});

test('a session id cannot point the counter outside the state dir', (t) => {
  const dir = tempDir(t);
  assert.strictEqual(path.dirname(triesFile(dir, '../../etc/x')), dir);
});

test('a count that cannot be saved ends the turn with a warning', (t) => {
  const stateDir = path.join(tempDir(t), 'missing');
  const r = decide({ input: { session_id: 's4' }, stateDir, check: fail });
  assert.strictEqual(r.code, 0);
  assert.match(JSON.parse(r.stdout).systemMessage, /can't be counted \(ENOENT\)/);
});

test('a check that hangs is stopped and reported as a failure', (t) => {
  const repo = tempDir(t);
  fs.mkdirSync(path.join(repo, 'scripts'));
  fs.writeFileSync(path.join(repo, 'scripts', 'check-repo.js'), 'setTimeout(() => {}, 30000);');
  const r = runChecks(repo, 300);
  assert.strictEqual(r.ok, false);
  assert.match(r.output, /ETIMEDOUT/);
});

test('the hook exits 0 and stays quiet when both checks pass', (t) => {
  const r = runHook(t, { checkRepo: '', unitTest: "require('node:test')('fine', () => {});" });
  assert.deepStrictEqual([r.status, r.stdout, r.stderr], [0, '', '']);
});

test('a failing consistency check blocks with its last 80 lines and skips the unit tests', (t) => {
  const r = runHook(t, {
    checkRepo: "for (let i = 1; i <= 100; i++) console.log('line ' + i); process.exitCode = 1;",
    unitTest: "require('node:test')('never runs', () => { throw new Error('ran anyway'); });",
  });
  assert.strictEqual(r.status, 2);
  assert.match(r.stderr, /^\$ node scripts\/check-repo\.js\n…\nline 21\n/);
  assert.match(r.stderr, /\nline 100\n/);
  assert.doesNotMatch(r.stderr, /never runs|ran anyway/);
});

test('a failing unit test blocks and is named on stderr', (t) => {
  const r = runHook(t, {
    checkRepo: '',
    unitTest: "require('node:test')('broken thing', () => { throw new Error('boom'); });",
  });
  assert.strictEqual(r.status, 2);
  assert.match(r.stderr, /^\$ node --test /);
  assert.match(r.stderr, /broken thing/);
});

test('the hook checks the worktree Claude moved into, also from a subfolder', (t) => {
  const passing = { checkRepo: '', unitTest: "require('node:test')('fine', () => {});" };
  const worktree = fakeRepo(t, { ...passing, checkRepo: "console.log('worktree broken'); process.exitCode = 1;" });
  for (const cwd of [worktree, path.join(worktree, 'scripts')]) {
    const r = runHook(t, passing, cwd);
    assert.strictEqual(r.status, 2);
    assert.match(r.stderr, /worktree broken/);
  }
});

test('the hook checks the starting folder when Claude is outside any checkout', (t) => {
  const r = runHook(t, { checkRepo: "console.log('start broken'); process.exitCode = 1;", unitTest: '' }, tempDir(t));
  assert.strictEqual(r.status, 2);
  assert.match(r.stderr, /start broken/);
});
