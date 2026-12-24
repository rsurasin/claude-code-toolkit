'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { readAuthorData, snapshotScope, scopeChanges } = require('./publish');

test('records the run and the one-way door where the CI review reads them, without touching the scope', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-data-'));
  try {
    const file = path.join(dir, 'body.md');
    const run = (...args) => spawnSync(process.execPath, [path.join(__dirname, 'pr-data.js'), '--body-file', file, ...args], { encoding: 'utf8' });
    const body = '## Summary\nDo X.\n';
    fs.writeFileSync(file, body);
    assert.strictEqual(run('--runtime', 'PASS', '--ran', 'the replay -->, 2 cases').status, 0);
    assert.deepStrictEqual(readAuthorData(fs.readFileSync(file, 'utf8')).data, { runtime_verification: 'PASS', runtime_ran: 'the replay -->, 2 cases' });
    // Recorded again after scope was added: one marker, the other data kept.
    fs.appendFileSync(file, '\n## Scope changes\n- 2026-12-24 also Y\n');
    assert.strictEqual(run('--one-way', 'drops a column').status, 0);
    const last = run('--runtime', 'NOT RUN', '--ran', 'the service was down');
    assert.strictEqual(last.status, 0);
    const now = fs.readFileSync(file, 'utf8');
    assert.strictEqual(now.match(/<!--/g).length, 1);
    assert.deepStrictEqual(readAuthorData(now).data, { runtime_verification: 'NOT RUN', runtime_ran: 'the service was down', one_way_door: true, one_way_reason: 'drops a column' });
    const change = scopeChanges(snapshotScope({ body, issue: null }), now, null);
    assert.deepStrictEqual([change.flags, change.entries.length], [[], 1]);

    for (const args of [[], ['--runtime', 'PASS'], ['--ran', 'x'], ['--runtime', 'FINE', '--ran', 'x'], ['--one-way'], ['--nope', 'x']]) {
      const p = run(...args);
      assert.strictEqual(p.status, 2, args.join(' '));
      assert.match(p.stderr, /Usage/);
    }
    assert.strictEqual(fs.readFileSync(file, 'utf8'), now, 'a refused call changes nothing');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
