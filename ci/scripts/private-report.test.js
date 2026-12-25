'use strict';

// The private report's text, there and back, and whose comments count.

const test = require('node:test');
const assert = require('node:assert');
const pr = require('./private-report');

const SHA = 'a'.repeat(40);
const finding = (over = {}) => ({
  id: 'F1', status: 'introduced', severity: 'HIGH', security: true, file: 'src/a.js', line: 2, what: 'SQL built from input', failure: 'a quote → another query', impact: 'every user',
  consequence: 'any table is read', blast_radius: 'the database', trigger: 'a crafted term', evidence: 'traced', reversible: false, fix: 'bind it', ...over,
});
const round = (over = {}) => ({ pr: 5, round: 1, headSha: SHA, findings: [finding()], gaps: [], oneWayReason: null, record: '', ...over });
const by = (login, type = 'User') => ({ author: { __typename: type, login } });
const posted = (body, over = {}) => ({ ...by('claude-reborn[bot]', 'Bot'), body, lastEditedAt: null, ...over });
const read = (comment, ids = ['F1'], sent = { F1: 9 }) => pr.readDetails({ public_repo: true, findings: ids.map((id) => finding({ id })), private_report: { id: 'GHSA-x', sent } }, {
  github: {
    reportComment: async (report, n) => {
      assert.deepStrictEqual([report, n], ['GHSA-x', 9]);
      if (comment instanceof Error) throw comment;
      return comment;
    },
  },
  botLogin: 'claude-reborn',
  pr: 5,
});

test('a round goes in whole and each finding comes back by its ID', async () => {
  const { body, sent } = pr.renderRound(round({
    findings: [finding(), finding({ id: 'F2', what: 'a path from input', file: null, line: null }), { id: 'F3', status: 'resolved', severity: 'HIGH', security: true, what: 'gone', fix_commit: 'abc1234' }],
    gaps: ['no test for src/a.js:2'], oneWayReason: 'changes auth', record: 'Session record: Grep  password',
  }));
  assert.deepStrictEqual(sent, ['F1', 'F2', 'F3']);
  assert.match(body, /## Round 1 of PR #5 \(`aaaaaaa`\)[\s\S]*Fixed in:\*\* abc1234[\s\S]*One-way door:\*\* changes auth[\s\S]*Gap:\*\* no test for[\s\S]*Grep {2}password$/);
  const { details, problems } = await read(posted(body), ['F1', 'F2'], { F1: 9, F2: 9 });
  assert.deepStrictEqual(problems, {});
  assert.match(details.F1, /^### F1 \[HIGH\] introduced `src\/a\.js:2`[\s\S]*SQL built from input[\s\S]*\*\*Failure:\*\* a quote[\s\S]*\*\*Fix:\*\* bind it/);
  assert.doesNotMatch(details.F1, /a path from input/);
  assert.doesNotMatch(details.F2, /changes auth|Grep/);
  // However GitHub gives the line breaks back.
  assert.deepStrictEqual((await read(posted(body.replace(/\n/g, '\r\n')))).details.F1, details.F1);
});

test("only the App's own unedited comment about this PR counts, and a failure says nothing of GitHub's", async () => {
  const { body } = pr.renderRound(round());
  const cases = {
    'edited, or is not': [posted(body, { lastEditedAt: 't2' }), posted(body, by('claude-reborn')), posted(body, by('mallory')), posted(body, { author: null }), posted(pr.renderRound(round({ pr: 6 })).body), posted('hello')],
    'does not describe it': [posted(pr.renderRound(round({ findings: [finding({ id: 'F2' })] })).body)],
    'GitHub answered 404': [Object.assign(new Error('GET /x failed: 404 secret words'), { status: 404 })],
    'could not be reached': [new TypeError('fetch failed')],
  };
  for (const [words, comments] of Object.entries(cases)) {
    for (const comment of comments) {
      const { details, problems } = await read(comment);
      assert.deepStrictEqual(details, {}, words);
      assert.match(problems.F1, new RegExp(words));
      assert.doesNotMatch(problems.F1, /secret words/);
    }
  }
  assert.match((await read(null, ['F2'])).problems.F2, /not sent/);
});

test('a comment that is too long loses the record first, then its least severe findings', () => {
  const findings = [1, 2, 3].map((n) => finding({ id: `F${n}`, what: 'x'.repeat(1000) }));
  const whole = pr.renderRound(round({ findings, record: 'r'.repeat(500) }));
  const noRecord = pr.renderRound(round({ findings, record: 'r'.repeat(500) }), whole.body.length - 100);
  assert.deepStrictEqual(noRecord.sent, ['F1', 'F2', 'F3']);
  assert.match(noRecord.body, /The session record is cut/);
  const fewer = pr.renderRound(round({ findings, record: 'r'.repeat(500) }), 3000);
  assert.deepStrictEqual(fewer.sent, ['F1', 'F2']);
  assert.ok(fewer.body.length <= 3000);
});

test('findReport: the App\'s own open report for this PR, never one a stranger sent', () => {
  const made = (n, author = { login: 'claude-reborn[bot]', type: 'Bot' }) => ({ ghsa_id: `GHSA-${n}`, author, description: pr.newReport(n).description });
  const who = { pr: 5, botLogin: 'claude-reborn' };
  assert.strictEqual(pr.findReport([made(6), made(5)], who), 'GHSA-5');
  assert.strictEqual(pr.findReport([made(5, { login: 'mallory', type: 'User' }), made(5, null), { ...made(5), description: null }], who), null);
  assert.doesNotMatch(JSON.stringify(pr.newReport(5)), /F\d|src/);
});
