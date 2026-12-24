'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { OVERVIEW_MARKER, findOverview, renderOverview } = require('./overview');

const SHA = 'abc1234'.padEnd(40, '0');
const result = (round, over = {}) => ({
  round,
  status: 'blocked',
  risk: { label: 'HIGH (findings)' },
  overview: { findings: [{ id: 'F1', line: '- **F1** [HIGH] `src/a.js:10` — double charge' }, { id: 'F10', line: '- **F10** [LOW] — naming' }], resolved: [], still_open: [], needs: ['HIGH F1 unresolved'], ...over },
});
const RECORD = (n) => `**Session record (${n})**: 1 tool call.\n\n<details><summary>What the session ran</summary>\n\n\`\`\`text\nran Read ${'x'.repeat(500)}\n\`\`\`\n\n</details>\n`;
const base = { sha: SHA, url: 'https://x/1', record: RECORD(1) };

test('one section a round, and a resolved finding is struck through where it was listed', () => {
  const r1 = renderOverview({ ...base, previous: null, result: result(1) });
  assert.strictEqual(r1.create, true);
  assert.ok(r1.body.startsWith(`${OVERVIEW_MARKER}\n## Round 1 (\`abc1234\`)`));
  assert.match(r1.body, /\*\*Status:\*\* `blocked` · \*\*Risk:\*\* HIGH \(findings\) · \[details\]\(https:\/\/x\/1\)/);
  assert.match(r1.body, /Session record \(1\)/);

  const r2 = renderOverview({ ...base, record: '', previous: r1.body, result: result(2, { findings: [], resolved: ['F1'], still_open: ['F10'], needs: [] }) });
  assert.strictEqual(r2.create, false);
  assert.match(r2.body, /^- ~~\*\*F1\*\* \[HIGH\] `src\/a\.js:10` — double charge~~ resolved in round 2$/m);
  assert.match(r2.body, /^- \*\*F10\*\* \[LOW\] — naming$/m);
  assert.match(r2.body, /## Round 2 .*\n\n.*\n\n- no new findings\n\nStill open from earlier rounds: F10\n\nNeeds human review: nothing beyond a normal review$/);
  // A finding resolved once isn't struck again.
  const r3 = renderOverview({ ...base, record: '', previous: r2.body, result: result(3, { findings: [], resolved: ['F1'] }) });
  assert.strictEqual(r3.body.match(/resolved in round/g).length, 1);
});

test('a full comment drops the oldest session records first, then starts a new one', () => {
  const r1 = renderOverview({ ...base, previous: null, result: result(1) }).body;
  const next = { ...base, record: RECORD(2), previous: r1, result: result(2) };
  const cut = renderOverview(next, 1700);
  assert.strictEqual(cut.create, false);
  assert.ok(cut.body.length <= 1700);
  assert.strictEqual(cut.body.match(/Session record cut to make room/g).length, 1);
  assert.match(cut.body, /## Round 1/);
  // The whole record goes, whatever its text holds.
  const html = renderOverview({ ...base, record: RECORD(1).replace('text\n', 'text\nGrep  </details>\n'), previous: null, result: result(1) }).body;
  assert.match(html, /Grep {2}<\/details>/);
  const gone = renderOverview({ ...next, previous: html }, 1700).body;
  assert.strictEqual(gone.match(/<\/details>/g).length, 1);
  const moved = renderOverview(next, 600);
  assert.strictEqual(moved.create, true);
  assert.ok(moved.body.length <= 600);
  assert.doesNotMatch(moved.body, /## Round 1/);
});

test('findOverview: only the App\'s own, its latest, edited or not', () => {
  const c = (id, over = {}) => ({ id, author: { __typename: 'Bot', login: 'claude-reborn' }, body: `${OVERVIEW_MARKER}\nx`, createdAt: 't', lastEditedAt: 'later', ...over });
  const found = (...comments) => (findOverview(comments, 'claude-reborn[bot]') || {}).id;
  assert.strictEqual(found(c(1), c(2, { lastEditedAt: null }), c(3, { body: `quotes ${OVERVIEW_MARKER}` })), 2);
  assert.strictEqual(found(c(1, { author: { __typename: 'User', login: 'claude-reborn' } }), c(2, { author: null })), undefined);
});
