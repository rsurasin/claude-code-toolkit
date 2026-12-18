'use strict';

// Unit tests for .claude/hooks/on-stop.js. The checks are faked: running the
// real ones here would make the suite run itself.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { decide, triesFile, MAX_TRIES } = require('../.claude/hooks/on-stop.js');

const pass = () => ({ ok: true, output: '' });
const fail = () => ({ ok: false, output: '$ node scripts/check-repo.js\nREADME.md: broken' });

function stateDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'stop-hook-test-'));
}

test('passes, then blocks 3 failures, then gives up with a warning', () => {
  const dir = stateDir();
  const input = { session_id: 's1' };
  const codes = [pass, fail, fail, fail, fail].map((check) => decide({ input, stateDir: dir, check }).code);
  assert.deepStrictEqual(codes, [0, 2, 2, 2, 0]);
  const last = decide({ input, stateDir: dir, check: fail });
  assert.strictEqual(last.code, 0);
  assert.match(JSON.parse(last.stdout).systemMessage, new RegExp(`after ${MAX_TRIES} tries`));
});

test('a blocked try puts the failures on stderr and text on stdout', () => {
  const r = decide({ input: { session_id: 's2' }, stateDir: stateDir(), check: fail });
  assert.strictEqual(r.code, 2);
  assert.match(r.stderr, /README\.md: broken/);
  assert.match(r.stderr, /try 1 of 3/);
  assert.ok(r.stdout.trim().length > 0);
});

test('a pass resets the count', () => {
  const dir = stateDir();
  const input = { session_id: 's3' };
  decide({ input, stateDir: dir, check: fail });
  decide({ input, stateDir: dir, check: fail });
  decide({ input, stateDir: dir, check: pass });
  const codes = [fail, fail, fail, fail].map((check) => decide({ input, stateDir: dir, check }).code);
  assert.deepStrictEqual(codes, [2, 2, 2, 0]);
});

test('sessions count separately', () => {
  const dir = stateDir();
  for (let i = 0; i < MAX_TRIES; i++) decide({ input: { session_id: 'a' }, stateDir: dir, check: fail });
  assert.strictEqual(decide({ input: { session_id: 'b' }, stateDir: dir, check: fail }).code, 2);
});

test('a session id cannot point the counter outside the state dir', () => {
  const dir = stateDir();
  assert.strictEqual(path.dirname(triesFile(dir, '../../etc/x')), dir);
});
