'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const rr = require('./review-report');

function finding(over = {}) {
  return {
    id: 'F1',
    status: 'introduced',
    severity: 'MEDIUM',
    file: 'lib/a.js',
    line: 3,
    what: 'something is off',
    failure: 'x → y',
    impact: 'users on the free tier',
    consequence: 'charged twice',
    blast_radius: 'one user',
    trigger: 'a retry after a timeout',
    evidence: 'traced',
    reversible: true,
    fix: 'do z',
    call: 'contained',
    ...over,
  };
}

function report(findings = [], over = {}) {
  return { kind: 'review', range: 'a...b', one_way_door: false, findings, gaps: [], ...over };
}

const high = (over) => finding({ severity: 'HIGH', call: undefined, perf_regression: false, ...over });
const errorsOf = (obj, options) => rr.validateReport(obj, options).errors.join('\n');

function valid(obj, options) {
  const res = rr.validateReport(obj, options);
  assert.deepStrictEqual(res.errors, []);
  return res.report;
}

test('a complete report validates and keeps its fields', () => {
  const rep = valid(report([finding()]));
  assert.strictEqual(rep.one_way_door, false);
  const f = rep.findings[0];
  assert.deepStrictEqual([f.evidence, f.reversible, f.blast_radius, f.style, f.security], ['traced', true, 'one user', false, false]);
  valid(report([]));
});

test('the JSON example in reviewer.md passes', () => {
  const text = fs.readFileSync(path.join(__dirname, '..', 'reviewer.md'), 'utf8');
  valid(JSON.parse(text.match(/```json\n([\s\S]*?)\n```/)[1]));
});

test('field errors name the finding and the field', () => {
  const errs = errorsOf(report([finding({ id: 'X1', severity: 'SEVERE', status: 'new', what: '' })]));
  assert.match(errs, /findings\[0\] \(X1\): "id" must be "F<n>"/);
  assert.match(errs, /"severity" must be one of CRITICAL, HIGH, MEDIUM, LOW/);
  assert.match(errs, /"status" must be one of/);
  assert.match(errs, /"what"/);
  assert.match(errorsOf(null), /must be a JSON object/);
  assert.match(errorsOf(report([null])), /findings\[0\]: must be an object/);
  assert.match(errorsOf(report([], { findings: undefined })), /"findings" must be an array/);
  assert.match(errorsOf(report([], { kind: 'closing-review' })), /"kind" must be one of review, re-review/);
});

test('unknown fields are rejected, so a misspelled "security" fails', () => {
  assert.match(errorsOf(report([finding({ secuirty: true })])), /unknown field "secuirty"/);
  for (const key of ['gap', 'verdict', 'dropped']) assert.match(errorsOf(report([], { [key]: [] })), new RegExp(`unknown top-level field "${key}"`));
});

test('IDs are unique within a report and normalized to upper case', () => {
  assert.match(errorsOf(report([finding(), finding({ line: 4 })])), /F1 is already the ID/);
  const rep = valid(report([finding({ id: 'f2' })]));
  assert.strictEqual(rep.findings[0].id, 'F2');
});

test('steering text is a security finding of at least MEDIUM', () => {
  assert.match(errorsOf(report([finding({ steering: true })])), /steering text is a security finding/);
  assert.match(errorsOf(report([finding({ steering: true, security: true, severity: 'LOW' })])), /at least MEDIUM/);
  valid(report([finding({ steering: true, security: true, severity: 'MEDIUM' })]));
});

test('locations: ./ and the repo root are dropped, path:LINE split, :COL dropped, absolute outside the repo rejected', () => {
  const rep = valid(report([
    finding({ id: 'F1', file: './lib/a.js', line: '7' }),
    finding({ id: 'F2', file: '/repo/lib/b.js', line: null }),
    finding({ id: 'F3', file: 'lib/c.js:12:5', line: null }),
    finding({ id: 'F4', file: 'lib/d.js', line: '3-9' }),
    finding({ id: 'F5', file: null, line: null }),
  ]), { repoRoot: '/repo' });
  assert.deepStrictEqual(rep.findings.map((f) => [f.file, f.line]), [
    ['lib/a.js', '7'], ['lib/b.js', null], ['lib/c.js', '12'], ['lib/d.js', '3-9'], [null, null],
  ]);
  assert.match(errorsOf(report([finding({ file: '/elsewhere/x.js' })]), { repoRoot: '/repo' }), /repo-relative/);
  assert.match(errorsOf(report([finding({ line: 'twelve' })])), /"line" must be a line number/);
});

test('locations: file:LINE must agree with line, and a range never runs backwards', () => {
  const rep = valid(report([finding({ id: 'F1', file: 'lib/a.js:5', line: 5 })]));
  assert.deepStrictEqual([rep.findings[0].file, rep.findings[0].line], ['lib/a.js', '5']);
  assert.match(errorsOf(report([finding({ file: 'lib/a.js:5', line: 7 })])), /matching any :LINE in "file"/);
  assert.match(errorsOf(report([finding({ line: '12-10' })])), /start ≤ end/);
  assert.match(errorsOf(report([finding({ file: 'lib/a.js:12-10', line: null })])), /start ≤ end/);
});

test('calls: below HIGH needs contained or not contained; not contained needs its test and reason', () => {
  assert.match(errorsOf(report([finding({ call: undefined })])), /needs "call"/);
  valid(report([high()]));
  assert.match(errorsOf(report([finding({ call: 'not contained' })])), /"call_test"[\s\S]*"call_reason"/);
  for (const call of ['maybe', 'must fix']) assert.match(errorsOf(report([finding({ call })])), /"call" must be/);
  assert.match(errorsOf(report([finding({ call_test: 'scope' })])), /"call_test" goes only with/);
  valid(report([finding({ call: 'not contained', call_test: 'Scope', call_reason: 'issue #7 never asked for it' })]));
});

test('fields that belong to one status are rejected on another', () => {
  assert.match(errorsOf(report([finding({ status: 'existing' })])), /"call" goes only on an introduced finding/);
  assert.match(errorsOf(report([finding({ fix_commit: 'abcdef1' })])), /"fix_commit" goes only on a resolved finding/);
  assert.match(errorsOf(report([finding({ status: 'resolved', call: undefined })])), /needs "fix_commit"/);
  assert.match(errorsOf(report([finding({ status: 'resolved', call: undefined, fix_commit: 'not-a-sha' })])), /needs "fix_commit"/);
  valid(report([finding({ status: 'resolved', call: undefined, fix_commit: 'ABCDEF1' })]));
});

test('gaps drop "None" entries', () => {
  assert.deepStrictEqual(valid(report([], { gaps: ['None'] })).gaps, []);
  assert.deepStrictEqual(valid(report([], { gaps: ['the queue service is not in this repo'] })).gaps, ['the queue service is not in this repo']);
});

test('an open finding must state impact, consequence, blast radius, trigger, evidence, reversible and fix', () => {
  for (const key of ['impact', 'consequence', 'blast_radius', 'trigger', 'fix']) {
    assert.match(errorsOf(report([finding({ [key]: undefined })])), new RegExp(`"${key}"`));
    assert.match(errorsOf(report([finding({ [key]: '  ' })])), new RegExp(`"${key}"`));
  }
  assert.match(errorsOf(report([finding({ evidence: 'guessed' })])), /"evidence" must be one of traced, inferred/);
  assert.match(errorsOf(report([finding({ evidence: 'reproduced' })])), /this review runs no code/);
  assert.match(errorsOf(report([finding({ evidence: undefined })])), /"evidence"/);
  assert.match(errorsOf(report([finding({ reversible: undefined })])), /"reversible"/);
  assert.match(errorsOf(report([finding({ reversible: 'yes' })])), /"reversible" must be true or false/);
  // An existing finding needs them too.
  assert.match(errorsOf(report([finding({ status: 'existing', call: undefined, impact: undefined })])), /"impact"/);
});

test('a resolved finding needs only its ID, grade, what and fix_commit', () => {
  const res = rr.validateReport(report([{ id: 'F1', status: 'resolved', severity: 'HIGH', security: false, what: 'gone', fix_commit: 'abc1234' }], { kind: 're-review' }));
  assert.deepStrictEqual(res.errors, []);
});

test('a one-way-door call needs its reason', () => {
  assert.match(errorsOf(report([], { one_way_door: true })), /"one_way_reason" must say why/);
  assert.match(errorsOf(report([], { one_way_door: 'yes' })), /"one_way_door" must be true or false/);
  // The call is required: left out or null, it never reads as two-way.
  const { one_way_door, ...noCall } = report([]);
  assert.match(errorsOf(noCall), /"one_way_door" must be true or false, got nothing/);
  assert.match(errorsOf(report([], { one_way_door: null })), /"one_way_door" must be true or false, got null/);
  const res = rr.validateReport(report([], { one_way_door: true, one_way_reason: 'adds a migration' }));
  assert.deepStrictEqual(res.errors, []);
  assert.strictEqual(res.report.one_way_door, true);
  assert.strictEqual(res.report.one_way_reason, 'adds a migration');
});

test('every introduced HIGH or CRITICAL finding makes the serious-performance-regression call', () => {
  // Left out or null, it never reads as no regression.
  assert.match(errorsOf(report([high({ perf_regression: undefined })])), /F1\): an introduced HIGH finding says whether it is a serious "perf_regression"/);
  assert.match(errorsOf(report([high({ severity: 'CRITICAL', perf_regression: null })])), /an introduced CRITICAL finding says whether/);
  assert.match(errorsOf(report([high({ perf_regression: 'yes' })])), /"perf_regression" must be true or false/);
  assert.match(errorsOf(report([finding({ perf_regression: true })])), /a serious performance regression is HIGH or CRITICAL, but this one is MEDIUM/);
  assert.match(errorsOf(report([high({ status: 'existing', perf_regression: true })])), /for a regression the diff introduces, but this finding is existing/);
  for (const perf_regression of [true, false]) {
    const res = rr.validateReport(report([high({ perf_regression })]));
    assert.deepStrictEqual(res.errors, []);
    assert.strictEqual(res.report.findings[0].perf_regression, perf_regression);
  }
  // A finding that can't be one needn't say so.
  assert.strictEqual(rr.validateReport(report([finding()])).report.findings[0].perf_regression, false);
  // The call sits on a finding, never on the report, where nothing would show or block it.
  assert.match(errorsOf(report([], { perf_regression: true })), /unknown top-level field "perf_regression"/);
});

test('style findings are LOW and capped at five', () => {
  const style = (n) => finding({ id: `F${n}`, severity: 'LOW', style: true });
  assert.match(errorsOf(report([finding({ style: true })])), /a style finding is LOW, but this one is MEDIUM/);
  assert.deepStrictEqual(rr.validateReport(report([1, 2, 3, 4, 5].map(style))).errors, []);
  assert.match(errorsOf(report([1, 2, 3, 4, 5, 6].map(style))), /6 style findings, but the cap is 5/);
  // A resolved style finding doesn't count toward the cap.
  const resolved = { id: 'F6', status: 'resolved', severity: 'LOW', what: 'gone', fix_commit: 'abc1234', style: true };
  assert.deepStrictEqual(rr.validateReport(report([1, 2, 3, 4, 5].map(style).concat([resolved]), { kind: 're-review' })).errors, []);
});

test('parseChangedLines reads the new side, skipping context and pure deletions', () => {
  const diff = [
    'diff --git a/lib/a.js b/lib/a.js', '--- a/lib/a.js', '+++ b/lib/a.js',
    '@@ -1,2 +1,3 @@', ' keep', '+added', ' keep',
    '@@ -10 +10,0 @@', '-gone',
    'diff --git a/new.js b/new.js', '--- /dev/null', '+++ b/new.js', '@@ -0,0 +1,2 @@', '+x', '+y',
  ].join('\n');
  const m = rr.parseChangedLines(diff);
  assert.deepStrictEqual(m.get('lib/a.js'), [[2, 2]]);
  assert.deepStrictEqual(m.get('new.js'), [[1, 2]]);
});

test('an existing finding on a changed line, or on a changed file with no line, is rejected', () => {
  const changed = new Map([['lib/a.js', [[3, 5]]]]);
  const rep = valid(report([
    finding({ id: 'F1', status: 'existing', call: undefined, line: 4 }),
    finding({ id: 'F2', status: 'existing', call: undefined, line: 9 }),
    finding({ id: 'F3', status: 'existing', call: undefined, line: null }),
    finding({ id: 'F4', status: 'existing', call: undefined, file: 'lib/b.js', line: 4 }),
  ]));
  const errs = rr.checkExistingOnChangedLines(rep, changed).join('\n');
  assert.match(errs, /F1: lib\/a\.js:4 is on a line this branch changed/);
  assert.doesNotMatch(errs, /F2|F4/);
  assert.match(errs, /F3: .*has no "line"/);
});

test('a resolved finding\'s fix_commit must be one of the branch\'s commits', () => {
  const rep = valid(report([finding({ status: 'resolved', severity: 'HIGH', call: undefined, fix_commit: 'deadbee' })], { kind: 're-review' }));
  const commits = ['c1c1c1c0000000000000000000000000000000aa', 'deadbeef00000000000000000000000000000000'];
  assert.deepStrictEqual(rr.checkFixCommits(rep, commits), []);
  assert.match(rr.checkFixCommits(rep, commits.slice(0, 1)).join('\n'), /F1: "fix_commit" deadbee is not a commit on this branch/);
  assert.match(rr.checkFixCommits(rep, [...commits, 'deadbee1' + '0'.repeat(32)]).join('\n'), /matches more than one commit/);
});

test('checkReport checks the findings against the diff and its commits', (t) => {
  const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'review-report-'));
  t.after(() => fs.rmSync(repoRoot, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const commit = (text) => {
    fs.writeFileSync(path.join(repoRoot, 'a.js'), text);
    git('add', 'a.js');
    git('commit', '-q', '-m', 'change');
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q', '-b', 'main');
  const base = commit('one\ntwo\n');
  git('checkout', '-q', '-b', 'feat');
  const fix = commit('one\nTWO\n');
  const check = (...findings) => rr.checkReport(report(findings, { kind: 're-review' }), { repoRoot, base: 'main' }).join('\n');
  const old = (line) => finding({ status: 'existing', call: undefined, file: path.join(repoRoot, 'a.js'), line });
  const resolved = (fix_commit) => ({ id: 'F2', status: 'resolved', severity: 'HIGH', what: 'gone', fix_commit });
  assert.strictEqual(check(old(1), resolved(fix.slice(0, 7))), '');
  assert.match(check(old(2)), /F1: a\.js:2 is on a line this branch changed/);
  assert.match(check(resolved(base)), /F2: "fix_commit" [0-9a-f]+ is not a commit on this branch/);
  assert.match(check(finding({ what: '' })), /"what"/, 'the field checks run too');
  assert.throws(() => rr.checkReport(report([]), { repoRoot, base: 'nope' }));
  // The reviewed commit, whatever is checked out, and a diff of more than Node's 1 MiB default.
  const big = commit(`one\n${'x\n'.repeat(700000)}`);
  git('checkout', '-q', 'main');
  const at = (line, head) => rr.checkReport(report([finding({ status: 'existing', call: undefined, line, file: 'a.js' })]), { repoRoot, base: 'main', head }).join('\n');
  assert.match(at(2, fix), /on a line this branch changed/);
  assert.strictEqual(at(3, fix), '');
  assert.match(at(700001, big), /on a line this branch changed/);
});
