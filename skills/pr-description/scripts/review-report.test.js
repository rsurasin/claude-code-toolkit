'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const rr = require('./review-report');

const SCRIPT = path.join(__dirname, 'review-report.js');

function finding(over = {}) {
  return {
    id: 'F1',
    status: 'introduced',
    severity: 'LOW',
    sources: ['code-reviewer'],
    file: 'lib/a.js',
    line: 3,
    what: 'something is off',
    failure: 'x → y',
    fix: 'do z',
    call: 'contained',
    ...over,
  };
}

function report(findings = [], over = {}) {
  return { schema: rr.SCHEMA, kind: 'review', range: 'main...HEAD', merge_base: 'abc1234', files_reviewed: 2, findings, dropped: [], gaps: [], ...over };
}

function valid(obj, options) {
  const res = rr.validateReport(obj, options);
  assert.deepStrictEqual(res.errors, []);
  return res.report;
}

function errorsOf(obj, options) {
  return rr.validateReport(obj, options).errors.join('\n');
}

test('extractReport reads raw JSON or the last ```json block of a reply', () => {
  const r = report([finding()]);
  assert.strictEqual(rr.extractReport(JSON.stringify(r)).findings.length, 1);
  const reply = `Here is the review.\n\n\`\`\`json\n${JSON.stringify(report([]))}\n\`\`\`\n\nAnd the final one:\n\n\`\`\`json\n${JSON.stringify(r, null, 2)}\n\`\`\`\n`;
  assert.strictEqual(rr.extractReport(reply).findings.length, 1);
  assert.throws(() => rr.extractReport('no block here'), /no ```json block/);
  assert.throws(() => rr.extractReport('```json\n{bad\n```'), /not valid JSON/);
  assert.throws(() => rr.extractReport('{bad'), /not valid JSON/);
  assert.throws(() => rr.extractReport(''), /empty report/);
});

test('a clean report validates and derives PASS / NOT REQUIRED', () => {
  const rep = valid(report([]));
  const d = rr.derive(rep);
  assert.strictEqual(d.verdict, 'PASS');
  assert.strictEqual(d.fixLoop, 'NOT REQUIRED');
});

test('existing findings alone keep the verdict PASS', () => {
  const rep = valid(report([finding({ status: 'existing', severity: 'HIGH', call: undefined })]));
  assert.strictEqual(rr.derive(rep).verdict, 'PASS');
});

test('field errors name the finding and the field', () => {
  const errs = errorsOf(report([finding({ id: 'X1', severity: 'SEVERE', status: 'new', sources: [] , what: '' })]));
  assert.match(errs, /"id" must be "F<n>"/);
  assert.match(errs, /"severity" must be one of/);
  assert.match(errs, /"status" must be one of/);
  assert.match(errs, /"sources" must be a non-empty array/);
  assert.match(errs, /"what"/);
});

test('unknown fields are rejected, so a misspelled "security" fails', () => {
  assert.match(errorsOf(report([finding({ secuirty: true })])), /unknown field "secuirty"/);
});

test('IDs are unique within a report and normalized to upper case', () => {
  assert.match(errorsOf(report([finding(), finding({ line: 4 })])), /F1 is already the ID/);
  const rep = valid(report([finding({ id: 'f2' })]));
  assert.strictEqual(rep.findings[0].id, 'F2');
});

test('a /security-review finding must be a security finding', () => {
  assert.match(
    errorsOf(report([finding({ sources: ['/security-review'], severity: 'MEDIUM' })])),
    /\/security-review finding is a security finding/
  );
  valid(report([finding({ sources: ['/security-review'], severity: 'MEDIUM', security: true })]));
});

test('steering text is a security finding of at least MEDIUM', () => {
  assert.match(errorsOf(report([finding({ steering: true })])), /steering text is a security finding/);
  assert.match(errorsOf(report([finding({ steering: true, security: true })])), /at least MEDIUM/);
  valid(report([finding({ steering: true, security: true, severity: 'MEDIUM' })]));
});

test('at most 5 introduced LOW findings are marked style', () => {
  const styled = (n, over = {}) => Array.from({ length: n }, (_, i) => finding({ id: `F${i + 1}`, line: i + 1, style: true, ...over }));
  assert.strictEqual(valid(report(styled(rr.STYLE_CAP))).findings[0].style, true);
  assert.strictEqual(valid(report([finding()])).findings[0].style, false);
  assert.match(errorsOf(report(styled(rr.STYLE_CAP + 1))), /6 introduced LOW findings are marked "style" \(F1, F2, F3, F4, F5, F6\); report 5 at most/);
  // Existing or resolved style findings, and unmarked LOWs, don't count.
  valid(report([...styled(rr.STYLE_CAP), finding({ id: 'F9', line: 9 }), finding({ id: 'F8', line: 8, status: 'existing', style: true, call: undefined })]));
  assert.match(errorsOf(report([finding({ style: 'yes' })])), /"style" must be true or false/);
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

test('unknown top-level and dropped fields are rejected too', () => {
  assert.match(errorsOf(report([], { gap: ['semgrep not installed'] })), /unknown top-level field "gap"/);
  assert.match(errorsOf(report([], { verdict: 'PASS' })), /unknown top-level field "verdict"/);
  const drop = { source: '/code-review', candidate: 'x', reason: 'cant-happen', detail: 'y', extra: 1 };
  assert.match(errorsOf(report([], { dropped: [drop] })), /dropped\[0\]: unknown field "extra"/);
});

test('calls: below HIGH needs contained or not contained; not contained needs its test and reason', () => {
  assert.match(errorsOf(report([finding({ call: undefined })])), /needs "call"/);
  valid(report([finding({ severity: 'HIGH', call: undefined })]));
  assert.match(errorsOf(report([finding({ call: 'not contained' })])), /"call_test"[\s\S]*"call_reason"/);
  assert.match(errorsOf(report([finding({ call: 'maybe' })])), /"call" must be/);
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

test('an existing finding from a built-in needs its blame evidence', () => {
  const ex = finding({ status: 'existing', call: undefined, sources: ['/code-review'] });
  assert.match(errorsOf(report([ex])), /has no "blame"/);
  valid(report([{ ...ex, blame: 'lines 3-5 from 1a2b3c4 (2025-01-02), before the branch' }]));
  valid(report([{ ...ex, sources: ['code-reviewer'] }]));
});

test('dropped entries: the three reasons and their details', () => {
  const merged = { source: '/code-review', candidate: 'dup of F1', reason: 'merged', merged_into: 'F1' };
  assert.match(errorsOf(report([finding()], { dropped: [merged] })), /does not name \/code-review/);
  valid(report([finding({ sources: ['code-reviewer', '/code-review'] })], { dropped: [merged] }));
  assert.match(errorsOf(report([], { dropped: [merged] })), /"merged_into": the ID of a finding/);
  assert.match(errorsOf(report([], { dropped: [{ source: '/code-review', candidate: 'x', reason: 'cant-happen' }] })), /code path/);
  assert.match(errorsOf(report([], { dropped: [{ source: '/code-review', candidate: 'x', reason: 'not important' }] })), /"reason" must be one of/);
  valid(report([], { dropped: [{ source: '/security-review', candidate: 'quotes', reason: 'style', detail: 'single vs double quotes' }] }));
});

test('every /code-review candidate is a finding or a drop', () => {
  const rep = report([finding({ sources: ['code-reviewer', '/code-review'] })], {
    dropped: [{ source: '/code-review', candidate: 'y', reason: 'cant-happen', detail: 'guarded at lib/a.js:2' }],
  });
  valid(rep, { codeReviewCandidates: 2 });
  assert.match(errorsOf(rep, { codeReviewCandidates: 3 }), /reported 3 candidate\(s\), but this report accounts for 2/);
});

test('gaps drop "None" entries', () => {
  assert.deepStrictEqual(valid(report([], { gaps: ['None'] })).gaps, []);
  assert.deepStrictEqual(valid(report([], { gaps: ['semgrep not installed'] })).gaps, ['semgrep not installed']);
});

test('derive: must fix for CRITICAL/HIGH and for in-scope MEDIUMs when 2+', () => {
  const rep = valid(report([
    finding({ id: 'F1', severity: 'HIGH', call: 'not contained', call_test: 'scope', call_reason: 'r' }),
    finding({ id: 'F2', severity: 'MEDIUM', call: 'contained' }),
    finding({ id: 'F3', severity: 'MEDIUM', call: 'not contained', call_test: 'contract', call_reason: 'r' }),
    finding({ id: 'F4', severity: 'MEDIUM', call: 'not contained', call_test: 'scope', call_reason: 'r' }),
    finding({ id: 'F5', severity: 'LOW', call: 'must fix' }),
  ]));
  const d = rr.derive(rep);
  assert.deepStrictEqual(Object.fromEntries(d.calls), {
    F1: 'must fix', F2: 'must fix', F3: 'must fix', F4: 'not contained', F5: 'contained',
  });
  assert.strictEqual(d.fixLoop, 'REQUIRED');
  assert.strictEqual(d.verdict, 'ISSUES (HIGH)');
});

test('derive: one contained MEDIUM needs the fix loop; one not-contained MEDIUM or LOWs alone do not', () => {
  assert.strictEqual(rr.derive(valid(report([finding({ severity: 'MEDIUM' })]))).fixLoop, 'REQUIRED');
  assert.strictEqual(
    rr.derive(valid(report([finding({ severity: 'MEDIUM', call: 'not contained', call_test: 'size', call_reason: 'r' })]))).fixLoop,
    'NOT REQUIRED'
  );
  const lows = rr.derive(valid(report([finding(), finding({ id: 'F2' })])));
  assert.strictEqual(lows.fixLoop, 'NOT REQUIRED');
  assert.strictEqual(lows.verdict, 'ISSUES (LOW)');
});

function carried(previous, current, reverted) {
  return rr.checkCarriedForward(previous.map((p) => valid(p)), valid(current), reverted).join('\n');
}

const firstHigh = report([finding({ id: 'F1', severity: 'HIGH', security: true, call: undefined }), finding({ id: 'F2', severity: 'MEDIUM' })]);

test('the first grade holds: same or higher passes, lower or existing fails, security kept', () => {
  const kept = report([
    finding({ id: 'F1', severity: 'CRITICAL', security: true, call: undefined }),
    finding({ id: 'F2', severity: 'MEDIUM', disputed: 'pre-existing, says the author' }),
  ], { kind: 're-review' });
  assert.strictEqual(carried([firstHigh], kept), '');
  const lowered = report([
    finding({ id: 'F1', severity: 'HIGH', security: true, call: undefined }),
    finding({ id: 'F2', severity: 'LOW' }),
  ], { kind: 're-review' });
  assert.match(carried([firstHigh], lowered), /F2: an earlier report graded it introduced MEDIUM/);
  const existing = report([
    finding({ id: 'F1', severity: 'HIGH', security: true, call: undefined }),
    finding({ id: 'F2', severity: 'MEDIUM', status: 'existing', call: undefined }),
  ], { kind: 're-review' });
  assert.match(carried([firstHigh], existing), /F2: .*never fall or turn existing/);
  const lostSecurity = report([finding({ id: 'F1', severity: 'HIGH', call: undefined }), finding({ id: 'F2', severity: 'MEDIUM' })]);
  assert.match(carried([firstHigh], lostSecurity), /F1: .*security included/);
  const dropped = report([finding({ id: 'F2', severity: 'MEDIUM' })]);
  assert.match(carried([firstHigh], dropped), /F1: /);
});

test('a finding leaves only as resolved with its fix commit; a resolved entry may repeat; a resolved ID is not reused', () => {
  const resolved = report([
    finding({ id: 'F1', status: 'resolved', severity: 'HIGH', security: true, call: undefined, fix_commit: 'aaaaaaa' }),
    finding({ id: 'F2', status: 'resolved', severity: 'MEDIUM', call: undefined, fix_commit: 'bbbbbbb' }),
  ], { kind: 're-review' });
  assert.strictEqual(carried([firstHigh], resolved), '');
  assert.strictEqual(carried([firstHigh, resolved], resolved), '');
  const reuse = report([finding({ id: 'F1', severity: 'LOW' })], { kind: 're-review' });
  assert.match(carried([firstHigh, resolved], reuse), /F1: an earlier report used this ID/);
  const next = report([finding({ id: 'F3', severity: 'LOW' })], { kind: 're-review' });
  assert.strictEqual(carried([firstHigh, resolved], next), '');
});

test('a lowered grade that slipped one round still fails the next', () => {
  const lowered = report([
    finding({ id: 'F1', severity: 'HIGH', security: true, call: undefined }),
    finding({ id: 'F2', severity: 'LOW' }),
  ], { kind: 're-review' });
  assert.match(carried([firstHigh, lowered], lowered), /F2: an earlier report graded it introduced MEDIUM/);
});

test('runState: open findings at their first grade, reverted fixes reopen, closing-review findings are marked', () => {
  const r1 = valid(report([finding({ id: 'F1', severity: 'MEDIUM' }), finding({ id: 'F2' })]));
  const r2 = valid(report([
    finding({ id: 'F1', status: 'resolved', severity: 'MEDIUM', call: undefined, fix_commit: 'c1c1c1c' }),
    finding({ id: 'F2', status: 'resolved', call: undefined, fix_commit: 'c2c2c2c' }),
  ], { kind: 're-review' }));
  const r3 = valid(report([
    finding({ id: 'F1', status: 'resolved', severity: 'MEDIUM', call: undefined, fix_commit: 'c1c1c1c' }),
    finding({ id: 'F2', status: 'resolved', call: undefined, fix_commit: 'c2c2c2c' }),
    finding({ id: 'F3', severity: 'LOW', cleanup_commit: 'c2c2c2c' }),
    finding({ id: 'F4', severity: 'LOW' }),
  ], { kind: 'closing-review' }));
  const none = rr.runState([r1, r2, r3]);
  assert.deepStrictEqual(none.open.map((f) => [f.id, f.firstKind]), [['F3', 'closing-review'], ['F4', 'closing-review']]);
  const rev = rr.runState([r1, r2, r3], ['c2c2c2c']);
  assert.deepStrictEqual(rev.open.map((f) => [f.id, f.revertedFix]).sort(), [['F2', true], ['F4', false]]);
});

test('runState keeps the first grade when a later report lowered it', () => {
  const r1 = valid(report([finding({ id: 'F1', severity: 'HIGH', call: undefined })]));
  const r2 = valid(report([finding({ id: 'F1', severity: 'LOW' })], { kind: 're-review' }));
  const st = rr.runState([r1, r2]);
  assert.deepStrictEqual(st.open.map((f) => [f.id, f.severity, f.call]), [['F1', 'HIGH', 'contained']]);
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

test('gateVerdicts: rows from open findings by source; a built-in that did not run keeps its record', () => {
  const open = [
    { severity: 'MEDIUM', sources: ['code-reviewer', '/code-review'] },
    { severity: 'HIGH', sources: ['/security-review'] },
  ];
  assert.deepStrictEqual(rr.gateVerdicts(open, { 'Code review (built-in)': 'ran', 'Security (built-in)': 'ran' }), {
    'Code review': 'ISSUES (MEDIUM)',
    'Code review (built-in)': 'ISSUES (MEDIUM)',
    'Security (built-in)': 'ISSUES (HIGH)',
  });
  assert.deepStrictEqual(rr.gateVerdicts([], { 'Code review (built-in)': 'NOT RUN', 'Security (built-in)': 'N/A — docs-only diff' }), {
    'Code review': 'PASS',
    'Code review (built-in)': 'NOT RUN',
    'Security (built-in)': 'N/A — docs-only diff',
  });
});

test('renderReport writes the markdown report format', () => {
  const rep = valid(report([
    finding({ id: 'F1', severity: 'HIGH', security: true, sources: ['code-reviewer', '/security-review'], call: undefined, what: 'SQL built from input', failure: 'q=1 OR 1=1 → all rows', fix: 'bind it' }),
    finding({ id: 'F2', severity: 'MEDIUM', harness: true, file: 'AGENTS.md', line: 12, call: 'not contained', call_test: 'scope', call_reason: 'issue #7 never asked for it', disputed: 'the author says it is old' }),
    finding({ id: 'F3', status: 'existing', severity: 'LOW', call: undefined, file: 'lib/old.js', line: 1, what: 'old thing' }),
  ], {
    dropped: [{ source: '/code-review', candidate: 'null deref in parse', reason: 'cant-happen', detail: 'parse() returns early at lib/a.js:2' }],
    gaps: ['semgrep not installed'],
  }));
  const md = rr.renderReport(rep, { builtins: { 'Security (built-in)': 'ran' } });
  assert.match(md, /^## Code Review — 2 files$/m);
  assert.match(md, /^\*\*Scope:\*\* main\.\.\.HEAD \(merge base: abc1234\)$/m);
  assert.match(md, /^\*\*Verdict:\*\* ISSUES \(HIGH\)$/m);
  assert.match(md, /^\*\*Fix loop:\*\* REQUIRED \(F1\)$/m);
  assert.match(md, /^- \*\*\[HIGH\]\*\* \[security\] \(code-reviewer, \/security-review\) F1 lib\/a\.js:3 — SQL built from input Failure: q=1 OR 1=1 → all rows Fix: bind it → must fix$/m);
  assert.match(md, /^- \*\*\[MEDIUM\]\*\* \(code-reviewer\) F2 AGENTS\.md:12 \(harness\) — .* Disputed: the author says it is old → not contained: scope — issue #7 never asked for it$/m);
  assert.match(md, /### Existing\n- \*\*\[LOW\]\*\* \(code-reviewer\) F3 lib\/old\.js:1 — old thing/);
  assert.doesNotMatch(md, /### Resolved/);
  assert.match(md, /- \/code-review: null deref in parse — can't happen: parse\(\) returns early/);
  assert.match(md, /\| Code review \| ISSUES \(HIGH\) \|\n\| Security \(built-in\) \| ISSUES \(HIGH\) \|\n\n### Gaps\n- semgrep not installed/);
});

function git(dir, ...args) {
  return execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function scratchRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-report-'));
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'user.name', 't');
  fs.mkdirSync(path.join(dir, 'lib'));
  fs.writeFileSync(path.join(dir, 'lib/a.js'), 'one\ntwo\nthree\n');
  git(dir, 'add', 'lib/a.js');
  git(dir, 'commit', '-q', '-m', 'init');
  git(dir, 'checkout', '-q', '-b', 'feat');
  fs.writeFileSync(path.join(dir, 'lib/a.js'), 'one\nTWO\nthree\n');
  git(dir, 'commit', '-q', '-am', 'change');
  return dir;
}

function run(dir, args) {
  try {
    return { code: 0, out: execFileSync('node', [SCRIPT, ...args], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) };
  } catch (err) {
    return { code: err.status, out: `${err.stdout || ''}${err.stderr || ''}` };
  }
}

test('CLI check: OK with derived values, INVALID with every violation, --base required', () => {
  const dir = scratchRepo();
  const reply = path.join(dir, 'reply.md');
  fs.writeFileSync(reply, `Review done.\n\n\`\`\`json\n${JSON.stringify(report([finding({ severity: 'MEDIUM' })]))}\n\`\`\`\n`);
  let r = run(dir, ['check', '--review-file', reply, '--base', 'main']);
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /OK: report valid\. Verdict: ISSUES \(MEDIUM\)\. Fix loop: REQUIRED \(F1\)\./);
  assert.match(r.out, /F1 MEDIUM → contained/);

  const bad = path.join(dir, 'bad.json');
  fs.writeFileSync(bad, JSON.stringify(report([finding({ status: 'existing', line: 2 })])));
  r = run(dir, ['check', '--review-file', bad, '--base', 'main']);
  assert.strictEqual(r.code, 1);
  assert.match(r.out, /INVALID: 2 violation\(s\) in the code-reviewer report .*bad\.json\. Send these errors and the report.s path back to code-reviewer for a redo; don.t change the report:/);
  assert.doesNotMatch(r.out, /set "status"|set "security"/);
  assert.match(r.out, /"call" goes only on an introduced finding/);
  assert.match(r.out, /lib\/a\.js:2 is on a line this branch changed/);

  r = run(dir, ['check', '--review-file', bad]);
  assert.strictEqual(r.code, 2);
  assert.match(r.out, /--base is required/);
  r = run(dir, ['check', '--review-file', bad, '--base', 'nope']);
  assert.strictEqual(r.code, 2);

  const later = path.join(dir, 'later.json');
  fs.writeFileSync(later, JSON.stringify(report([finding({ severity: 'LOW' })], { kind: 're-review' })));
  r = run(dir, ['check', '--review-file', later, '--previous', reply, '--base', 'main', '--json']);
  assert.strictEqual(r.code, 1);
  const out = JSON.parse(r.out);
  assert.strictEqual(out.ok, false);
  assert.match(out.errors.join('\n'), /F1: an earlier report graded it introduced MEDIUM/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('CLI render prints the markdown report', () => {
  const dir = scratchRepo();
  const file = path.join(dir, 'r.json');
  fs.writeFileSync(file, JSON.stringify(report([])));
  const r = run(dir, ['render', '--review-file', file, '--builtin', 'Code review (built-in)=NOT RUN']);
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /\*\*Verdict:\*\* PASS/);
  assert.match(r.out, /\| Code review \(built-in\) \| NOT RUN \|/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('runState carries existing findings, dropped candidates and gaps that a re-review leaves out', () => {
  const r1 = valid(report([
    finding({ id: 'F1', status: 'existing', severity: 'CRITICAL', security: true, call: undefined, file: 'lib/b.js', line: 1 }),
    finding({ id: 'F2', severity: 'HIGH', call: undefined }),
  ], { gaps: ['semgrep not installed'] }));
  const r2 = valid(report([
    finding({ id: 'F2', status: 'resolved', severity: 'HIGH', call: undefined, fix_commit: 'c1c1c1c' }),
  ], { kind: 're-review' }));
  const st = rr.runState([r1, r2]);
  assert.deepStrictEqual(st.existing.map((f) => [f.id, f.severity]), [['F1', 'CRITICAL']]);
  assert.deepStrictEqual(st.resolved.map((f) => f.id), ['F2']);
  assert.deepStrictEqual(st.gaps, ['semgrep not installed']);
  assert.deepStrictEqual(st.open, []);
});

test('an existing finding keeps its ID, file and security flag across the run', () => {
  const ex = finding({ id: 'F2', status: 'existing', severity: 'CRITICAL', security: true, call: undefined, file: 'lib/legacy.js', line: 40 });
  const r1 = report([finding({ id: 'F1', severity: 'HIGH', call: undefined }), ex]);
  const resolvedF1 = finding({ id: 'F1', status: 'resolved', severity: 'HIGH', call: undefined, fix_commit: 'c1c1c1c' });
  // The ID handed to a new introduced finding.
  const reusedAsIntroduced = report([resolvedF1, finding({ id: 'F2', severity: 'LOW' })], { kind: 're-review' });
  assert.match(carried([r1], reusedAsIntroduced), /F2: an earlier report listed it as an existing security finding \(lib\/legacy\.js\)/);
  // Re-listed without its security flag, or at another file.
  const flagCleared = report([resolvedF1, { ...ex, security: false }], { kind: 're-review' });
  assert.match(carried([r1], flagCleared), /F2: .*it stays existing, at that file and a security finding, or leaves as resolved with the "fix_commit"/);
  const moved = report([resolvedF1, { ...ex, file: 'lib/other.js' }], { kind: 're-review' });
  assert.match(carried([r1], moved), /F2: an earlier report listed it as an existing/);
  // Re-listed unchanged, or left out: fine.
  assert.strictEqual(carried([r1], report([resolvedF1, ex], { kind: 're-review' })), '');
  assert.strictEqual(carried([r1], report([resolvedF1], { kind: 're-review' })), '');
});

test('runState keeps an existing finding a security finding once any report said so', () => {
  const ex = finding({ id: 'F2', status: 'existing', severity: 'CRITICAL', security: true, call: undefined, file: 'lib/legacy.js', line: 40 });
  const st = rr.runState([valid(report([ex])), valid(report([{ ...ex, security: false, severity: 'LOW' }], { kind: 're-review' }))]);
  assert.deepStrictEqual(st.existing.map((f) => [f.id, f.severity, f.security]), [['F2', 'CRITICAL', true]]);
});

test('runState lists each steering finding once', () => {
  const st = finding({ id: 'F1', severity: 'MEDIUM', security: true, steering: true, file: 'README.md', line: 3 });
  const res = rr.runState([valid(report([st])), valid(report([st], { kind: 're-review' })), valid(report([st], { kind: 're-review' }))]);
  assert.deepStrictEqual(res.steering.map((f) => f.id), ['F1']);
});

test('a resolved finding\'s fix_commit must be one of the branch\'s commits', () => {
  const rep = valid(report([finding({ id: 'F1', status: 'resolved', severity: 'HIGH', call: undefined, fix_commit: 'deadbee' })], { kind: 're-review' }));
  const commits = ['c1c1c1c0000000000000000000000000000000aa', 'deadbeef00000000000000000000000000000000'];
  assert.deepStrictEqual(rr.checkFixCommits(rep, commits), []);
  assert.match(rr.checkFixCommits(rep, commits.slice(0, 1)).join('\n'), /F1: "fix_commit" deadbee is not a commit on this branch/);
  assert.match(rr.checkFixCommits(rep, [...commits, 'deadbee1' + '0'.repeat(32)]).join('\n'), /matches more than one commit/);
});

test('CLI check: a fix_commit outside the branch fails', () => {
  const dir = scratchRepo();
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
  const first = path.join(dir, 'first.json');
  fs.writeFileSync(first, JSON.stringify(report([finding({ id: 'F1', severity: 'HIGH', call: undefined, file: 'lib/new.js', line: 1 })])));
  const resolved = (sha) => report([finding({ id: 'F1', status: 'resolved', severity: 'HIGH', call: undefined, file: 'lib/new.js', line: 1, fix_commit: sha })], { kind: 're-review' });
  const later = path.join(dir, 'later.json');
  fs.writeFileSync(later, JSON.stringify(resolved(head.slice(0, 7))));
  let r = run(dir, ['check', '--review-file', later, '--previous', first, '--base', 'main']);
  assert.strictEqual(r.code, 0, r.out);
  fs.writeFileSync(later, JSON.stringify(resolved('0000000')));
  r = run(dir, ['check', '--review-file', later, '--previous', first, '--base', 'main']);
  assert.strictEqual(r.code, 1, r.out);
  assert.match(r.out, /F1: "fix_commit" 0000000 is not a commit on this branch/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('an existing finding a fix commit removed leaves as resolved', () => {
  const ex = finding({ id: 'F2', status: 'existing', severity: 'MEDIUM', call: undefined, file: 'src/a.js', line: 40 });
  const r1 = report([finding({ id: 'F1', severity: 'HIGH', call: undefined, file: 'src/a.js', line: 10 }), ex]);
  const fixed = (id, sev) => finding({ id, status: 'resolved', severity: sev, call: undefined, file: 'src/a.js', line: id === 'F1' ? 10 : 40, fix_commit: 'c1c1c1c' });
  const r2 = report([fixed('F1', 'HIGH'), fixed('F2', 'MEDIUM')], { kind: 're-review' });
  assert.strictEqual(carried([r1], r2), '');
  const st = rr.runState([valid(r1), valid(r2)]);
  assert.deepStrictEqual(st.existing, []);
  assert.deepStrictEqual(st.resolved.map((f) => f.id), ['F1', 'F2']);
  // Once resolved, its ID is not handed to a new finding.
  const r3 = report([fixed('F1', 'HIGH'), finding({ id: 'F2', severity: 'LOW' })], { kind: 're-review' });
  assert.match(carried([r1, r2], r3), /F2: an earlier report used this ID/);
  // A resolution by a reverted commit leaves it existing.
  const reverted = rr.runState([valid(r1), valid(r2)], ['c1c1c1c']);
  assert.deepStrictEqual(reverted.existing.map((f) => f.id), ['F2']);
});

