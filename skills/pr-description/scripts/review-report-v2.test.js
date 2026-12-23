'use strict';

// code-review/v2: the CI review report (ci/reviewer.md).

const test = require('node:test');
const assert = require('node:assert');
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
  return { schema: rr.SCHEMA_V2, kind: 'review', range: 'a...b', one_way_door: false, findings, gaps: [], ...over };
}

const errorsOf = (obj) => rr.validateReport(obj).errors.join('\n');

test('a complete v2 report validates, defaults sources and keeps the v2 fields', () => {
  const res = rr.validateReport(report([finding()]));
  assert.deepStrictEqual(res.errors, []);
  assert.strictEqual(res.report.schema, 'code-review/v2');
  assert.strictEqual(res.report.one_way_door, false);
  const f = res.report.findings[0];
  assert.deepStrictEqual(f.sources, ['code-reviewer']);
  assert.strictEqual(f.evidence, 'traced');
  assert.strictEqual(f.reversible, true);
  assert.strictEqual(f.blast_radius, 'one user');
  assert.strictEqual(f.style, false);
});

test('v2: an open finding must state impact, consequence, blast radius, trigger, evidence, reversible and fix', () => {
  for (const key of ['impact', 'consequence', 'blast_radius', 'trigger', 'fix']) {
    assert.match(errorsOf(report([finding({ [key]: undefined })])), new RegExp(`"${key}"`));
    assert.match(errorsOf(report([finding({ [key]: '  ' })])), new RegExp(`"${key}"`));
  }
  assert.match(errorsOf(report([finding({ evidence: 'guessed' })])), /"evidence" must be one of reproduced, traced, inferred/);
  assert.match(errorsOf(report([finding({ evidence: undefined })])), /"evidence"/);
  assert.match(errorsOf(report([finding({ reversible: undefined })])), /"reversible"/);
  assert.match(errorsOf(report([finding({ reversible: 'yes' })])), /"reversible" must be true or false/);
  // An existing finding needs them too.
  assert.match(errorsOf(report([finding({ status: 'existing', call: undefined, impact: undefined })])), /"impact"/);
});

test('v2: a resolved finding needs only its ID, grade, what and fix_commit', () => {
  const res = rr.validateReport(report([{ id: 'F1', status: 'resolved', severity: 'HIGH', security: false, what: 'gone', fix_commit: 'abc1234' }], { kind: 're-review' }));
  assert.deepStrictEqual(res.errors, []);
});

test('v2: only code-reviewer is a source; built-in reports are not merged', () => {
  assert.match(errorsOf(report([finding({ sources: ['code-reviewer', '/code-review'] })])), /unknown source "\/code-review" \(expected code-reviewer\)/);
  assert.match(
    errorsOf(report([finding()], { dropped: [{ source: '/code-review', candidate: 'x', reason: 'cant-happen', detail: 'y' }] })),
    /"source" must be one of code-reviewer/
  );
  assert.deepStrictEqual(rr.validateReport(report([finding({ sources: ['code-reviewer'] })])).errors, []);
});

test('v2: a one-way-door call needs its reason', () => {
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

test('v2: every introduced HIGH or CRITICAL finding makes the serious-performance-regression call', () => {
  const high = (over) => finding({ severity: 'HIGH', call: undefined, ...over });
  // Left out or null, it never reads as no regression.
  assert.match(errorsOf(report([high()])), /F1\): an introduced HIGH finding says whether it is a serious "perf_regression"/);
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

test('v2: style findings are LOW and capped at five', () => {
  const style = (n) => finding({ id: `F${n}`, severity: 'LOW', style: true });
  assert.match(errorsOf(report([finding({ style: true })])), /a style finding is LOW, but this one is MEDIUM/);
  assert.deepStrictEqual(rr.validateReport(report([1, 2, 3, 4, 5].map(style))).errors, []);
  assert.match(errorsOf(report([1, 2, 3, 4, 5, 6].map(style))), /6 style findings, but the cap is 5/);
  // A resolved style finding doesn't count toward the cap.
  const resolved = { id: 'F6', status: 'resolved', severity: 'LOW', what: 'gone', fix_commit: 'abc1234', style: true };
  assert.deepStrictEqual(rr.validateReport(report([1, 2, 3, 4, 5].map(style).concat([resolved]), { kind: 're-review' })).errors, []);
});

test('v1 is unchanged: v2-only fields are unknown there, and v1 still validates', () => {
  const v1 = { schema: rr.SCHEMA, kind: 'review', findings: [{ id: 'F1', status: 'introduced', severity: 'LOW', sources: ['code-reviewer'], what: 'x', call: 'contained', impact: 'y' }] };
  assert.match(errorsOf(v1), /unknown field "impact"/);
  assert.match(errorsOf({ ...v1, one_way_door: false, findings: [] }), /unknown top-level field "one_way_door"/);
  const ok = rr.validateReport({ schema: rr.SCHEMA, findings: [] });
  assert.deepStrictEqual(ok.errors, []);
  assert.strictEqual(ok.report.schema, 'code-review/v1');
  assert.strictEqual('one_way_door' in ok.report, false);
  assert.match(errorsOf({ schema: 'code-review/v3', findings: [] }), /expected one of code-review\/v1, code-review\/v2/);
});
