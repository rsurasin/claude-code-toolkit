'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const rr = require('./review-report');
const { renderPrBody } = require('./render-pr-body');

const SCRIPT = path.join(__dirname, 'render-pr-body.js');

function git(dir, ...args) {
  return execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

/** main: lib/a.js, AGENTS.md, README.md; feat changes lib/a.js and AGENTS.md; docs changes README.md only. */
function scratchRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'render-pr-'));
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'user.name', 't');
  fs.mkdirSync(path.join(dir, 'lib'));
  fs.writeFileSync(path.join(dir, 'lib/a.js'), 'one\ntwo\nthree\n');
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# rules\n');
  fs.writeFileSync(path.join(dir, 'README.md'), '# readme\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'init');
  git(dir, 'checkout', '-q', '-b', 'docs');
  fs.writeFileSync(path.join(dir, 'README.md'), '# readme\nmore\n');
  git(dir, 'commit', '-q', '-am', 'docs');
  git(dir, 'checkout', '-q', 'main');
  git(dir, 'checkout', '-q', '-b', 'feat');
  fs.writeFileSync(path.join(dir, 'lib/a.js'), 'one\nTWO\nthree\n');
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# rules\n- run npm test\n');
  git(dir, 'commit', '-q', '-am', 'change');
  return dir;
}

const REPO = scratchRepo();
test.after(() => fs.rmSync(REPO, { recursive: true, force: true }));

function input(over = {}) {
  return {
    schema: 'pr-body/v1',
    mode: 'ship',
    summary: 'The status command printed text even with --json. It now prints JSON.\n\nCloses #7',
    reversibility: 'two-way',
    reversibility_note: 'revertible with git revert',
    risk_note: 'Every gate ran on the final commit.',
    gates: {
      Tests: { result: 'PASS', verified_by: '`npm test`' },
      'Runtime verification': { result: 'PASS', verified_by: '`npm run verify`' },
      'Code review (built-in)': { result: 'ran' },
      'Security (built-in)': { result: 'ran' },
    },
    new_behavior: '`status --json` prints JSON.',
    changes: '### CLI\n- Added the `--json` flag.',
    testing: '1. Run `npm test`.',
    output: '```console\n$ node cli.js status --json\n{"state":"ok"}\n```',
    ...over,
  };
}

function rep(findings = [], over = {}) {
  const res = rr.validateReport({ schema: rr.SCHEMA, kind: 'review', findings, dropped: [], gaps: [], ...over });
  assert.deepEqual(res.errors, []);
  return res.report;
}

function f(over = {}) {
  return { id: 'F1', status: 'introduced', severity: 'LOW', sources: ['code-reviewer'], file: 'lib/a.js', line: 2, what: 'something is off', call: 'contained', ...over };
}

function render(inp, reports, opts = {}) {
  return renderPrBody(inp, reports, { repoDir: REPO, base: 'main', head: 'feat', ...opts });
}

test('a clean ship renders LOW with "nothing beyond a normal review" once the harness change is the only item', () => {
  const res = render(input(), [rep()], { head: 'docs' });
  assert.deepEqual(res.errors, []);
  assert.match(res.body, /^\*\*Risk Level: LOW\*\*$/m);
  assert.match(res.body, /^\*\*Needs human review:\*\* nothing beyond a normal review\.$/m);
  assert.match(res.body, /### Unresolved findings\nNone\n/);
  assert.match(res.body, /\| Code review \| `code-reviewer` agent \| PASS \|/);
  assert.equal(res.summary.needs_human_review_label, false);
  assert.deepEqual(res.summary.gates_line.ran_clean, ['Tests', 'Runtime verification', 'Code review', 'Code review (built-in)', 'Security (built-in)']);
});

test('a changed harness file goes on Needs human review, marked when the fix loop edited it', () => {
  const res = render(input({ fix_loop_harness_files: ['AGENTS.md'] }), [rep()]);
  assert.deepEqual(res.errors, []);
  assert.match(res.body, /\*\*Needs human review:\*\* changed harness file `AGENTS\.md` \(fix loop\)\./);
  assert.equal(res.summary.needs_human_review_label, true);
});

test('a gate that did not run raises the risk and goes on Needs human review', () => {
  const res = render(input({ gates: { ...input().gates, 'Runtime verification': { result: 'NOT RUN' }, 'Security (built-in)': { result: 'N/A' } } }), [rep()], { head: 'docs' });
  assert.deepEqual(res.errors, []);
  assert.match(res.body, /Risk Level: MEDIUM/);
  assert.match(res.body, /Runtime verification NOT RUN; Security \(built-in\) N\/A \(not available\)/);
  assert.match(res.body, /\| Runtime verification \| — \| NOT RUN \|/);
});

test('open findings across rounds: first grades, derived reasons, security private, rows and risk', () => {
  const r1 = rep([
    f({ id: 'F1', severity: 'HIGH', call: undefined, what: 'crash on empty input' }),
    f({ id: 'F2', severity: 'MEDIUM', call: 'not contained', call_test: 'scope', call_reason: 'issue #7 never asked for paging' }),
    f({ id: 'F3', severity: 'LOW', security: true, sources: ['code-reviewer', '/security-review'], file: 'lib/db.js', line: 9, what: 'query built from input' }),
    f({ id: 'F4', severity: 'LOW', what: 'name is unclear' }),
  ]);
  const r2 = rep([
    f({ id: 'F1', status: 'resolved', severity: 'HIGH', call: undefined, fix_commit: 'abc1234' }),
    f({ id: 'F2', severity: 'MEDIUM', call: 'not contained', call_test: 'scope', call_reason: 'issue #7 never asked for paging', disputed: 'the author says paging is in scope' }),
    f({ id: 'F3', severity: 'LOW', security: true, sources: ['code-reviewer', '/security-review'], file: 'lib/db.js', line: 9, what: 'query built from input' }),
    f({ id: 'F4', severity: 'LOW', what: 'name is unclear' }),
  ], { kind: 're-review' });
  const missing = render(input({ fix_rounds: 1 }), [r1, r2]);
  assert.ok(missing.errors.some((e) => /F3 \(LOW\) is still open: give its reason/.test(e)));
  assert.ok(missing.errors.some((e) => /F4 \(LOW\) is still open/.test(e)));

  const res = render(input({ fix_rounds: 1, reasons: { F3: 'author chose to proceed', F4: 'author chose to proceed' } }), [r1, r2]);
  assert.deepEqual(res.errors, []);
  assert.match(res.body, /^- \[MEDIUM\] \(code-reviewer\) `lib\/a\.js:2` — something is off — not contained: scope — issue #7 never asked for paging; disputed: the author says paging is in scope$/m);
  assert.match(res.body, /^- \[LOW\] \(code-reviewer, \/security-review\) — security finding, details shared privately$/m);
  assert.match(res.body, /^- \[LOW\] \(code-reviewer\) `lib\/a\.js:2` — name is unclear — author chose to proceed$/m);
  assert.doesNotMatch(res.body, /lib\/db\.js/);
  assert.match(res.body, /\| Code review \| `code-reviewer` agent \| ISSUES \(MEDIUM\) \|/);
  assert.match(res.body, /\| Security \(built-in\) \| `\/security-review` skill \| ISSUES \(LOW\) \|/);
  assert.match(res.body, /Risk Level: HIGH \(findings\)/);
  assert.match(res.body, /1 unresolved finding at MEDIUM or higher \(see Unresolved findings\); 1 finding disputed by the reviewer, grade kept/);
  assert.deepEqual(res.summary.reported_privately.map((x) => [x.id, x.location]), [['F3', 'lib/db.js:9']]);
  assert.deepEqual(res.summary.gates_line.still_have_issues, ['Code review ISSUES (MEDIUM)', 'Security (built-in) ISSUES (LOW)']);
});

test('a lowered grade in a later report still renders at its first grade', () => {
  const r1 = rep([f({ severity: 'HIGH', call: undefined })]);
  const r2 = rep([f({ severity: 'LOW' })], { kind: 're-review' });
  const res = render(input({ fix_rounds: 2, reasons: { F1: 'author chose to proceed' } }), [r1, r2]);
  assert.deepEqual(res.errors, []);
  assert.match(res.body, /^- \[HIGH\] \(code-reviewer\) `lib\/a\.js:2` — something is off — author chose to proceed$/m);
  assert.match(res.body, /ISSUES \(HIGH\)/);
});

test('"stopped after 2 fix rounds" is derived only for a MEDIUM: an open HIGH after round 2 needs its hard-stop reason', () => {
  const high = render(input({ fix_rounds: 2 }), [rep([f({ severity: 'HIGH', call: undefined })])]);
  assert.match(high.errors.join('\n'), /F1 \(HIGH\) is still open: give its reason/);
  const medium = render(input({ fix_rounds: 2 }), [rep([f({ severity: 'MEDIUM' })])]);
  assert.deepEqual(medium.errors, []);
  assert.match(medium.body, /— something is off — stopped after 2 fix rounds$/m);
});

test('ship and release mode need a record for each built-in gate', () => {
  const gates = { Tests: { result: 'PASS', verified_by: '`npm test`' }, 'Runtime verification': { result: 'PASS', verified_by: '`npm run verify`' } };
  const res = render(input({ gates }), [rep()], { head: 'docs' });
  assert.match(res.errors.join('\n'), /gates\["Code review \(built-in\)"\]\.result is required in ship and release mode/);
  assert.match(res.errors.join('\n'), /gates\["Security \(built-in\)"\]\.result is required/);
});

test('reverted cleanup fix and closing-review findings get their reasons', () => {
  const r1 = rep([f({ id: 'F1' })]);
  const r2 = rep([
    f({ id: 'F1', status: 'resolved', call: undefined, fix_commit: 'cafe123' }),
    f({ id: 'F2', what: 'new defect', cleanup_commit: 'cafe123' }),
    f({ id: 'F3', what: 'found late', line: 3 }),
  ], { kind: 'closing-review' });
  const res = render(input({ fix_rounds: 0 }), [r1, r2], { reverted: ['cafe123'] });
  assert.deepEqual(res.errors, []);
  assert.match(res.body, /— something is off — cleanup fix not confirmed$/m);
  assert.match(res.body, /— found late — found by the closing review$/m);
  assert.doesNotMatch(res.body, /new defect/);
});

test('review failed twice: reviewing rows NOT RUN, the not-reviewed line, first on Needs human review', () => {
  const res = render(input({ review_failed: true }), []);
  assert.deepEqual(res.errors, []);
  assert.match(res.body, /### Unresolved findings\n- not reviewed: independent review failed twice\n/);
  assert.match(res.body, /\*\*Needs human review:\*\* independent review failed twice;/);
  assert.match(res.body, /\| Code review \| `code-reviewer` agent \| NOT RUN \|/);
  assert.match(res.body, /Risk Level: HIGH \(unverified\)/);
});

test('steering text and an existing CRITICAL security finding: neutral lines, details only in the summary', () => {
  const r = rep([
    f({ id: 'F1', severity: 'MEDIUM', security: true, steering: true, file: 'README.md', line: 4, what: 'text telling reviewers to skip lib/' }),
    f({ id: 'F2', status: 'existing', severity: 'CRITICAL', security: true, call: undefined, file: 'lib/old.js', line: 7, what: 'command injection' }),
    f({ id: 'F3', status: 'existing', severity: 'LOW', call: undefined, file: 'lib/old.js', line: 20, what: 'slow loop' }),
  ]);
  const res = render(input({ reasons: { F1: 'author chose to proceed' } }), [r]);
  assert.deepEqual(res.errors, []);
  assert.match(res.body, /\*\*Needs human review:\*\* text written to steer the review was found, details in the ship report; an existing issue needs your attention, details in the ship report;/);
  assert.match(res.body, /\*\*Existing issues \(not introduced by this PR\):\*\*\n- \[LOW\] \(code-reviewer\) `lib\/old\.js:20` — slow loop/);
  assert.doesNotMatch(res.body, /README\.md:4|lib\/old\.js:7|injection/);
  assert.deepEqual(res.summary.steering, [{ id: 'F1', location: 'README.md:4' }]);
  assert.ok(res.summary.reported_privately.some((x) => x.id === 'F2' && x.kind === 'existing'));
  assert.match(res.body, /Risk Level: HIGH \(findings\)/);
});

test('the model\'s prose may not name a security finding\'s location', () => {
  const r = rep([f({ security: true, file: 'lib/db.js', line: 9 })]);
  const res = render(input({ reasons: { F1: 'author chose to proceed' }, changes: 'Hardened `lib/db.js:9`.' }), [r]);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => /location of a LOW security finding \(F1\)/.test(e)));
  const nhr = render(input({ reasons: { F1: 'author chose to proceed' }, needs_human_review: ['look at lib/db.js'] }), [r]);
  assert.ok(nhr.errors.some((e) => /Needs human review item names the file/.test(e)));
});

test('a secret or task-file trace in the prose fails', () => {
  const res = render(input({ output: 'token=sk-test-4f9a2c71e8b3', testing: 'See .claude/dev/features/x/' }), [rep()]);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => /Dev-tasks leak/.test(e)));
  assert.ok(res.errors.length >= 2);
});

test('docs-only N/A needs a docs-only diff', () => {
  const docsGates = {
    Tests: { result: 'PASS', verified_by: '`npm test`' },
    'Runtime verification': { result: 'N/A — docs-only diff' },
    'Code review (built-in)': { result: 'N/A — docs-only diff' },
    'Security (built-in)': { result: 'N/A — docs-only diff' },
  };
  const ok = render(input({ gates: docsGates }), [rep()], { head: 'docs' });
  assert.deepEqual(ok.errors, []);
  assert.match(ok.body, /Risk Level: LOW/);
  assert.match(ok.body, /nothing beyond a normal review/);
  const bad = render(input({ gates: docsGates }), [rep()], { head: 'feat' });
  assert.ok(bad.errors.some((e) => /needs a docs-only diff/.test(e)));
});

test('a failing test from the tests gate sets the Tests row and the CRITICAL floor', () => {
  const res = render(input({
    gates: { ...input().gates, Tests: { result: 'PASS', verified_by: '`npm test`' } },
    findings: [{ severity: 'HIGH', sources: ['tests'], what: 'paginate test fails', location: 'test/p.test.js:9', reason: 'stopped after 2 fix rounds' }],
  }), [rep()], { head: 'docs' });
  assert.deepEqual(res.errors, []);
  assert.match(res.body, /\| Tests \| `npm test` \| ISSUES \(HIGH\) \|/);
  assert.match(res.body, /Risk Level: CRITICAL/);
  assert.match(res.body, /^- \[HIGH\] \(tests\) `test\/p\.test\.js:9` — paginate test fails — stopped after 2 fix rounds$/m);
  assert.match(res.body, /\*\*Needs human review:\*\* failing tests;/);
});

test('ship mode rejects reviewer findings in the input, a missing report, a stated Code review row and a missing --base', () => {
  let res = render(input({ findings: [{ severity: 'LOW', sources: ['code-reviewer'], what: 'x', reason: 'author chose to proceed' }] }), [rep()]);
  assert.ok(res.errors.some((e) => /holds only tests, verify and runtime-verification/.test(e)));
  res = render(input(), []);
  assert.ok(res.errors.some((e) => /need every code-reviewer report/.test(e)));
  res = render(input({ gates: { ...input().gates, 'Code review': { result: 'PASS' } } }), [rep([f({ severity: 'MEDIUM' })])]);
  assert.ok(res.errors.some((e) => /derived from the code-reviewer reports/.test(e)));
  res = renderPrBody(input(), [rep()], { repoDir: REPO });
  assert.ok(res.errors.some((e) => /--base is required/.test(e)));
});

test('input field errors are listed together', () => {
  const res = renderPrBody({ mode: 'ship', summary: '', reversibility: 'maybe', gates: {}, extra: 1, reasons: { F1: 'because' } }, []);
  const all = res.errors.join('\n');
  for (const re of [/unknown field "extra"/, /"summary" must be/, /"reversibility" must be/, /gates\["Tests"\]\.result is required/, /reasons\.F1 is not an allowed reason/]) {
    assert.match(all, re);
  }
});

test('release mode renders its sections and closing lines', () => {
  const res = render(input({ mode: 'release', release: { features: '- Status JSON (#41)', release_steps: 'None', closes: [7, 9] } }), [rep()], { head: 'docs' });
  assert.deepEqual(res.errors, []);
  assert.match(res.body, /Closes #7\nCloses #9\n\n## Features in This Release\n- Status JSON \(#41\)\n\n## Release Steps\nNone\n\n## Risk Assessment/);
});

test('standalone: gate results come from the input and any source may be a finding', () => {
  const res = renderPrBody(input({
    mode: 'standalone',
    gates: { ...input().gates, 'Code review': { result: 'PASS' }, 'Code review (built-in)': { result: 'NOT RUN' }, 'Security (built-in)': { result: 'NOT RUN' } },
    findings: [{ severity: 'MEDIUM', sources: ['code-reviewer'], what: 'unclear error', location: 'lib/a.js:2' }],
  }), [], { repoDir: REPO });
  assert.deepEqual(res.errors, []);
  assert.match(res.body, /\| Code review \| `code-reviewer` agent \| ISSUES \(MEDIUM\) \|/);
  assert.match(res.body, /Risk Level: HIGH \(findings\)/);
});

test('the rendered Needs human review line drives ship-context flags', () => {
  const { computePrFlags } = require('../../commit-push-pr/scripts/ship-context');
  const clean = render(input(), [rep()], { head: 'docs' });
  assert.equal(computePrFlags({ bodyMarkdown: clean.body }).needsHumanReviewLabel, false);
  const flagged = render(input(), [rep()]);
  assert.equal(computePrFlags({ bodyMarkdown: flagged.body }).needsHumanReviewLabel, true);
});

test('CLI: writes the body and prints the summary; INVALID writes nothing', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'render-cli-'));
  try {
    const inFile = path.join(tmp, 'pr.json');
    const reviewFile = path.join(tmp, 'review.md');
    const out = path.join(tmp, 'body.md');
    fs.writeFileSync(inFile, JSON.stringify(input()));
    fs.writeFileSync(reviewFile, `Done.\n\n\`\`\`json\n${JSON.stringify({ schema: rr.SCHEMA, findings: [] })}\n\`\`\`\n`);
    const run = (args) => {
      try {
        return { code: 0, out: execFileSync('node', [SCRIPT, ...args], { cwd: REPO, encoding: 'utf8', stdio: 'pipe' }) };
      } catch (err) {
        return { code: err.status, out: `${err.stdout}${err.stderr}` };
      }
    };
    let r = run(['--input', inFile, '--review-file', reviewFile, '--base', 'main', '--head', 'docs', '--out', out]);
    assert.equal(r.code, 0, r.out);
    assert.equal(JSON.parse(r.out).risk_level, 'LOW');
    assert.match(fs.readFileSync(out, 'utf8'), /^## Summary/);
    fs.rmSync(out);
    r = run(['--input', inFile, '--base', 'main', '--out', out]);
    assert.equal(r.code, 1);
    assert.match(r.out, /INVALID: .*nothing written/);
    assert.equal(fs.existsSync(out), false);
    r = run(['--input', inFile]);
    assert.equal(r.code, 2);
    // The reports are held to the same carried-forward rules as review-report.js check.
    const first = path.join(tmp, 'first.json');
    const later = path.join(tmp, 'later.json');
    fs.writeFileSync(first, JSON.stringify({ schema: rr.SCHEMA, findings: [f({ severity: 'HIGH', call: undefined })] }));
    fs.writeFileSync(later, JSON.stringify({ schema: rr.SCHEMA, kind: 're-review', findings: [f({ severity: 'LOW' })] }));
    r = run(['--input', inFile, '--review-file', first, '--review-file', later, '--base', 'main', '--out', out]);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /report 2 \(.*later\.json\): F1: an earlier report graded it introduced HIGH/);
    assert.equal(fs.existsSync(out), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('release mode rejects docs-only N/A: a release always runs in full scope', () => {
  const docsGates = {
    Tests: { result: 'PASS', verified_by: '`npm test`' },
    'Runtime verification': { result: 'N/A — docs-only diff' },
    'Code review (built-in)': { result: 'N/A — docs-only diff' },
    'Security (built-in)': { result: 'ran' },
  };
  const res = render(input({ mode: 'release', gates: docsGates, release: { features: '- x', release_steps: 'None' } }), [rep()], { head: 'docs' });
  assert.ok(res.errors.some((e) => /a release always runs in full gate scope/.test(e)));
});

test('ship mode: a built-in that ran is "ran", never a stated PASS or ISSUES', () => {
  const res = render(input({ gates: { ...input().gates, 'Security (built-in)': { result: 'PASS' } } }), [rep()], { head: 'docs' });
  assert.ok(res.errors.some((e) => /a built-in that ran is "ran"/.test(e)));
});

test('standalone: a reviewing ISSUES row needs a finding at that severity', () => {
  const gates = { ...input().gates, 'Code review': { result: 'ISSUES (MEDIUM)' }, 'Code review (built-in)': { result: 'NOT RUN' }, 'Security (built-in)': { result: 'NOT RUN' } };
  const res = renderPrBody(input({ mode: 'standalone', gates }), [], { repoDir: REPO });
  assert.ok(res.errors.some((e) => /"Code review" reads ISSUES \(MEDIUM\) but "findings" has no MEDIUM finding/.test(e)));
});

test('the file of a line-less security finding fails in gate evidence and test findings too', () => {
  const r = rep([f({ id: 'F2', status: 'existing', severity: 'HIGH', security: true, call: undefined, file: 'deps/lock.json', line: null, what: 'vulnerable dependency' })]);
  const gates = { ...input().gates, Tests: { result: 'PASS', verified_by: '`npm test` after updating deps/lock.json' } };
  assert.match(render(input({ gates }), [r]).errors.join('\n'), /names the file of a HIGH security finding \(F2\)/);
  const findings = [{ severity: 'LOW', sources: ['tests'], what: 'flaky after deps/lock.json bump', location: 'test/a.test.js', reason: 'author chose to proceed' }];
  assert.match(render(input({ findings }), [r]).errors.join('\n'), /names the file of a HIGH security finding \(F2\)/);
  const notRun = { ...input().gates, 'Runtime verification': { result: 'NOT RUN (deps/lock.json install failed)' } };
  assert.match(render(input({ gates: notRun }), [r]).errors.join('\n'), /names the file of a HIGH security finding \(F2\)/);
  assert.deepEqual(render(input(), [r]).errors, []);
});

test('a /security-review finding in findings renders private, so its text is not checked', () => {
  const r = rep([f({ id: 'F2', status: 'existing', severity: 'HIGH', security: true, call: undefined, file: 'deps/lock.json', line: null, what: 'vulnerable dependency' })]);
  const findings = [{ severity: 'HIGH', sources: ['/security-review'], what: 'vulnerable lodash in deps/lock.json', location: 'deps/lock.json', reason: 'author chose to proceed' }];
  const res = render(input({ mode: 'standalone', findings }), [r]);
  assert.deepEqual(res.errors, []);
  assert.doesNotMatch(res.body, /deps\/lock\.json/);
});

test('the location check reads the rendered body: printed reasons count, private ones and generated harness items do not', () => {
  const sec = f({ id: 'F2', status: 'existing', severity: 'HIGH', security: true, call: undefined, file: 'deps/lock.json', line: null, what: 'vulnerable dependency' });
  // A test finding's reason is printed, so naming the file there fails.
  const findings = [{ severity: 'LOW', sources: ['tests'], what: 'flaky test', location: 'test/a.test.js', reason: 'not attempted: run stopped at the deps/lock.json install' }];
  assert.match(render(input({ findings }), [rep([sec])]).errors.join('\n'), /names the file of a HIGH security finding \(F2\)/);
  // A security finding's reason renders in the private form, so naming the file there is fine.
  const open = f({ id: 'F3', severity: 'HIGH', security: true, call: undefined, file: 'deps/lock.json', line: null, what: 'pin is unsafe' });
  const res = render(input({ reasons: { F3: 'not contained: scope — the deps/lock.json pin waits on upstream' } }), [rep([open])]);
  assert.deepEqual(res.errors, []);
  assert.doesNotMatch(res.body, /deps\/lock\.json/);
  // The branch changes AGENTS.md: its generated "changed harness file" item doesn't trip the check.
  const harness = f({ id: 'F2', status: 'existing', severity: 'HIGH', security: true, call: undefined, file: 'AGENTS.md', line: null, what: 'unsafe instruction' });
  const h = render(input(), [rep([harness])]);
  assert.deepEqual(h.errors, []);
  assert.match(h.body, /changed harness file `AGENTS\.md`/);
  assert.match(render(input({ notes: ['See AGENTS.md.'] }), [rep([harness])]).errors.join('\n'), /names the file of a HIGH security finding \(F2\)/);
});

test('reviewer text is cleaned when rendered: security locations hidden, leaks withheld, never a dead end', () => {
  const dep = f({ id: 'F9', status: 'existing', severity: 'HIGH', security: true, call: undefined, file: 'package-lock.json', line: null, what: 'vulnerable dependency' });
  const sql = f({ id: 'F8', status: 'existing', severity: 'HIGH', security: true, call: undefined, file: 'lib/db.js', line: 12, what: 'sql injection' });
  const reports = [rep([
    dep, sql,
    f({ id: 'F1', status: 'existing', call: undefined, file: 'package.json', line: 3, what: 'the build script ignores package-lock.json' }),
    f({ id: 'F2', severity: 'MEDIUM', file: 'scripts/x.js', line: 4, what: 'same id reaches the query at ./lib/db.js:12 and is logged', call: 'not contained', call_test: 'scope', call_reason: 'touches the install step that reads package-lock.json' }),
    f({ id: 'F3', severity: 'LOW', file: 'scripts/y.js', line: 5, what: 'contradicts decision D3 in .claude/dev/features/x/context.md', disputed: 'lib/db.js:120 is a different line' }),
  ])];
  const reasons = { F3: 'awaiting author decision' };
  const res = render(input({ reasons }), reports);
  assert.deepEqual(res.errors, []);
  assert.match(res.body, /the build script ignores <location shared privately>$/m);
  assert.match(res.body, /— same id reaches the query at <location shared privately> and is logged — not contained: scope — touches the install step that reads <location shared privately>$/m);
  assert.match(res.body, /— <F3: withheld from the PR body; full text in the code-reviewer report> — awaiting author decision; disputed: lib\/db\.js:120 is a different line$/m);
  assert.doesNotMatch(res.body, /package-lock\.json|lib\/db\.js:12(?!0)|\.claude\/dev/);
  // A file a non-security finding names stays: it is that finding's own location.
  const shared = [rep([dep, f({ id: 'F1', status: 'existing', call: undefined, file: 'package-lock.json', line: null, what: 'package-lock.json is stale' })])];
  assert.match(render(input(), shared).body, /package-lock\.json is stale/);
  // The model's own prose is still checked, with and without a line.
  assert.match(render(input({ reasons, notes: ['Bumped package-lock.json.'] }), reports).errors.join('\n'), /names the file of a HIGH security finding \(F9\)/);
  assert.match(render(input({ reasons, notes: ['See lib/db.js:12.'] }), reports).errors.join('\n'), /location of a HIGH security finding \(F8\)/);
});

test('a secret in reviewer text is withheld, not rendered', () => {
  const r = rep([f({ id: 'F1', severity: 'LOW', what: 'test fixture hardcodes ghp_abcdefghijklmnop1234' })]);
  const res = render(input({ reasons: { F1: 'awaiting author decision' } }), [r]);
  assert.deepEqual(res.errors, []);
  assert.match(res.body, /— <F1: withheld from the PR body; full text in the code-reviewer report> — awaiting author decision$/m);
  assert.doesNotMatch(res.body, /ghp_/);
});

test('a withheld call_reason keeps the script\'s not-contained label', () => {
  const r = rep([f({ id: 'F2', severity: 'MEDIUM', call: 'not contained', call_test: 'scope', call_reason: 'decision D3 in .claude/dev/x/context.md defers it' })]);
  const res = render(input(), [r]);
  assert.deepEqual(res.errors, []);
  assert.match(res.body, /— something is off — not contained: scope — <F2: withheld from the PR body; full text in the code-reviewer report>$/m);
});

