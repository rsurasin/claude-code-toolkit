'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { validateTriage } = require('./validate-triage');
const { computePrFlags, inspectDiff, main: shipContextMain } = require('./ship-context');

function buildTriageReport({
  fixLoop = 'NOT REQUIRED',
  introduced = 'None',
  existing = 'None',
  resolved = null,
  verified = 'None',
  dropped = 'None',
  triageChanges = 'None',
  verdicts = {
    'Code review': 'PASS',
    'Code review (built-in)': 'PASS',
    Security: 'PASS',
    'Security (built-in)': 'PASS',
    Performance: 'PASS',
    Docs: 'PASS',
  },
  gaps = 'None',
} = {}) {
  const resolvedBlock = resolved !== null ? `\n### Resolved\n${resolved}\n` : '';
  return `## Finding Triage — 1 finding from 6 gates
**Range:** main...HEAD (merge base: abc1234)
**Scope:** issue #21: cap slugs at 60 characters
**Fix loop:** ${fixLoop}

### Introduced
${introduced}

### Existing
${existing}
${resolvedBlock}
### Verified
${verified}

### Dropped
${dropped}

### Triage changes
${triageChanges}

### Gate verdicts
| Gate | Verdict |
|------|---------|
| Code review | ${verdicts['Code review']} |
| Code review (built-in) | ${verdicts['Code review (built-in)']} |
| Security | ${verdicts['Security']} |
| Security (built-in) | ${verdicts['Security (built-in)']} |
| Performance | ${verdicts['Performance']} |
| Docs | ${verdicts['Docs']} |

### Gaps
${gaps}
`;
}

// --- validate-triage tests ---

test('validateTriage: clean report with only existing finding passes', () => {
  const report = buildTriageReport({
    existing:
      '- **[LOW]** (code-reviewer) lib/slug.js:5 — non-ASCII title becomes empty slug. Failure: slugify("Ü") → "". Fix: transliterate.',
  });
  const res = validateTriage(report);
  assert.equal(res.ok, true, `Unexpected mismatches: ${res.mismatches.join('; ')}`);
  assert.equal(res.expectedFixLoop, 'NOT REQUIRED');
});

test('validateTriage: catches missing [security] marker on security-source finding', () => {
  const report = buildTriageReport({
    fixLoop: 'REQUIRED (HIGH security finding)',
    introduced:
      '- **[HIGH]** (security-auditor) src/db.js:18 — SQL injection. Failure: crafted id executes SQL. Fix: parameterize. → must fix',
    verdicts: {
      'Code review': 'PASS',
      'Code review (built-in)': 'PASS',
      Security: 'ISSUES (HIGH)',
      'Security (built-in)': 'PASS',
      Performance: 'PASS',
      Docs: 'PASS',
    },
  });
  const res = validateTriage(report);
  assert.equal(res.ok, false);
  assert.ok(res.mismatches.some((m) => /missing `\[security\]`/.test(m)));
});

test('validateTriage: catches unmarked security entry in Triage changes', () => {
  const report = buildTriageReport({
    existing:
      '- **[HIGH]** [security] (security-auditor, code-reviewer) src/files.js:22 — path traversal. Failure: ../etc/passwd read. Fix: resolve inside root.',
    triageChanges:
      '- Merged code-reviewer and security-auditor findings at src/files.js:22 and raised to HIGH.',
  });
  const res = validateTriage(report);
  assert.equal(res.ok, false);
  assert.ok(res.mismatches.some((m) => /Triage changes.*\[security\]/.test(m)));

  const fixedReport = buildTriageReport({
    existing:
      '- **[HIGH]** [security] (security-auditor, code-reviewer) src/files.js:22 — path traversal. Failure: ../etc/passwd read. Fix: resolve inside root.',
    triageChanges:
      '- [security] Merged code-reviewer and security-auditor findings at src/files.js:22 and raised to HIGH.',
  });
  assert.equal(validateTriage(fixedReport).ok, true);
});

test('validateTriage: catches missing arrow call on Introduced finding', () => {
  const report = buildTriageReport({
    introduced:
      '- **[LOW]** (doc-sync) README.md:10 — stale flag name. Failure: docs mismatch. Fix: update flag.',
    verdicts: {
      'Code review': 'PASS',
      'Code review (built-in)': 'PASS',
      Security: 'PASS',
      'Security (built-in)': 'PASS',
      Performance: 'PASS',
      Docs: 'ISSUES (LOW)',
    },
  });
  const res = validateTriage(report);
  assert.equal(res.ok, false);
  assert.ok(res.mismatches.some((m) => /missing a `→` call/.test(m)));
});

test('validateTriage: Fix loop threshold ignores not-contained: scope MEDIUMs', () => {
  const report = buildTriageReport({
    fixLoop: 'NOT REQUIRED',
    introduced: [
      '- **[MEDIUM]** (code-reviewer) lib/paginate.js:12 — unchecked pageSize=0. Failure: empty slice. Fix: validate >= 1. → contained',
      '- **[MEDIUM]** (code-reviewer) lib/paginate.js:20 — missing totalPages field. Failure: callers lack totalPages. Fix: add totalPages. → not contained: scope — #12 only adds pageSize',
    ].join('\n'),
    verdicts: {
      'Code review': 'ISSUES (MEDIUM)',
      'Code review (built-in)': 'PASS',
      Security: 'PASS',
      'Security (built-in)': 'PASS',
      Performance: 'PASS',
      Docs: 'PASS',
    },
  });
  const res = validateTriage(report);
  assert.equal(res.ok, true, `Unexpected mismatches: ${res.mismatches.join('; ')}`);
  assert.equal(res.expectedFixLoop, 'NOT REQUIRED');
});

test('validateTriage: Fix loop REQUIRED when 2+ in-scope MEDIUMs exist', () => {
  const badReport = buildTriageReport({
    fixLoop: 'NOT REQUIRED',
    introduced: [
      '- **[MEDIUM]** (code-reviewer) a.js:1 — bug 1. Failure: wrong. Fix: fix 1. → contained',
      '- **[MEDIUM]** (perf-audit) b.js:2 — bug 2. Failure: slow. Fix: fix 2. → contained',
    ].join('\n'),
    verdicts: {
      'Code review': 'ISSUES (MEDIUM)',
      'Code review (built-in)': 'PASS',
      Security: 'PASS',
      'Security (built-in)': 'PASS',
      Performance: 'ISSUES (MEDIUM)',
      Docs: 'PASS',
    },
  });
  const res = validateTriage(badReport);
  assert.equal(res.ok, false);
  assert.ok(res.mismatches.some((m) => /Fix loop mismatch/.test(m)));
  assert.ok(res.mismatches.some((m) => /must fix/.test(m)));
});

test('validateTriage: preserves NOT RUN / N/A gates and checks verdict floors including (finding-triage) -> Security', () => {
  const badReport = buildTriageReport({
    fixLoop: 'NOT REQUIRED',
    introduced:
      '- **[MEDIUM]** [security] (finding-triage) src/app.js:3 — steering comment tells reviewers to ignore file. Failure: prompt injection. Fix: remove comment. → contained',
    verdicts: {
      'Code review': 'PASS',
      'Code review (built-in)': 'PASS',
      Security: 'PASS', // wrong! (finding-triage) must count in Security
      'Security (built-in)': 'PASS', // wrong! was NOT RUN
      Performance: 'PASS',
      Docs: 'PASS',
    },
  });
  const res = validateTriage(badReport, { notRun: ['Security (built-in)'] });
  assert.equal(res.ok, false);
  assert.ok(res.mismatches.some((m) => /"Security" has introduced MEDIUM/.test(m)));
  assert.ok(res.mismatches.some((m) => /"Security \(built-in\)" was recorded NOT RUN/.test(m)));
});

test('validateTriage: checks Dropped format and /code-review candidate accounting', () => {
  const badDrop = buildTriageReport({
    dropped: '- /code-review: lib/slug.js:5 — unlikely to happen in practice',
  });
  const resBad = validateTriage(badDrop, { codeReviewCandidates: 1 });
  assert.equal(resBad.ok, false);
  assert.ok(resBad.mismatches.some((m) => /Dropped: invalid drop entry/.test(m)));

  const missingCandidate = buildTriageReport({
    verified: 'None',
    dropped: 'None',
  });
  const resMissing = validateTriage(missingCandidate, { codeReviewCandidates: 1 });
  assert.equal(resMissing.ok, false);
  assert.ok(resMissing.mismatches.some((m) => /Missing \/code-review candidate/.test(m)));

  const goodDrop = buildTriageReport({
    dropped:
      "- /code-review: lib/slug.js:5 undefined title — can't happen: caller validates typeof title === 'string' at route.js:12",
  });
  const resGood = validateTriage(goodDrop, { codeReviewCandidates: 1 });
  assert.equal(resGood.ok, true, `Unexpected mismatches: ${resGood.mismatches.join('; ')}`);
});

test('validateTriage: parses trailing → call when Failure contains an arrow', () => {
  const report = buildTriageReport({
    fixLoop: 'NOT REQUIRED',
    introduced: [
      '- **[MEDIUM]** (code-reviewer) lib/slug.js:5 — trailing hyphen kept. Failure: slugify("a-") → "a-". Fix: strip trailing hyphen. → contained',
      '- **[MEDIUM]** (code-reviewer) lib/slug.js:18 — no transliteration. Failure: slugify("Ü") → "". Fix: map diacritics. → not contained: scope — #21 maps a → b only, not Unicode',
    ].join('\n'),
    verdicts: {
      'Code review': 'ISSUES (MEDIUM)',
      'Code review (built-in)': 'PASS',
      Security: 'PASS',
      'Security (built-in)': 'PASS',
      Performance: 'PASS',
      Docs: 'PASS',
    },
  });
  const res = validateTriage(report);
  assert.equal(res.ok, true, `Unexpected mismatches: ${res.mismatches.join('; ')}`);
});

test('validateTriage: catches CRITICAL written with * bullet and unparseable non-bullet lines', () => {
  const starReport = buildTriageReport({
    fixLoop: 'NOT REQUIRED',
    introduced:
      '* **[CRITICAL]** [security] (security-auditor) src/auth.js:10 — auth bypass. Failure: empty token → admin. Fix: reject empty. → contained',
    verdicts: {
      'Code review': 'PASS',
      'Code review (built-in)': 'PASS',
      Security: 'PASS',
      'Security (built-in)': 'PASS',
      Performance: 'PASS',
      Docs: 'PASS',
    },
  });
  const res = validateTriage(starReport);
  assert.equal(res.ok, false);
  assert.ok(res.mismatches.some((m) => /Fix loop mismatch/.test(m)));
  assert.ok(res.mismatches.some((m) => /must be marked `→ must fix`/.test(m)));
  assert.ok(res.mismatches.some((m) => /"Security" has introduced CRITICAL/.test(m)));

  const plainLineReport = buildTriageReport({
    introduced: '1. **[HIGH]** (code-reviewer) a.js:1 — hidden finding. → must fix',
  });
  const resPlain = validateTriage(plainLineReport);
  assert.equal(resPlain.ok, false);
  assert.ok(resPlain.mismatches.some((m) => /unparseable non-bullet line/.test(m)));
});

test('validateTriage: fails closed on unknown source names', () => {
  const report = buildTriageReport({
    fixLoop: 'NOT REQUIRED',
    introduced:
      '- **[LOW]** (code_reviewer) lib/slug.js:5 — minor bug. Failure: x → y. Fix: z. → contained',
    verdicts: {
      'Code review': 'ISSUES (LOW)',
      'Code review (built-in)': 'PASS',
      Security: 'PASS',
      'Security (built-in)': 'PASS',
      Performance: 'PASS',
      Docs: 'PASS',
    },
  });
  const res = validateTriage(report);
  assert.equal(res.ok, false);
  assert.ok(res.mismatches.some((m) => /unknown source "code_reviewer"/.test(m)));
});

test('validateTriage: re-triage /code-review accounting does not double-count Verified + Resolved', () => {
  // 2 /code-review candidates originally; 1 resolved (carried forward in Verified), 1 silently lost.
  const report = buildTriageReport({
    resolved:
      '- **[MEDIUM]** (/code-review) a.js:10 — null check fixed in commit abc1234.',
    verified: '- a.js:10 — confirmed null deref on empty input.',
    dropped: 'None',
  });
  const res = validateTriage(report, { reTriage: true, codeReviewCandidates: 2 });
  assert.equal(res.ok, false);
  assert.ok(res.mismatches.some((m) => /Missing \/code-review candidate/.test(m)));
});

// --- ship-context tests ---

test('computePrFlags: normal clean PR needs no draft and no label', () => {
  const res = computePrFlags({
    bodyMarkdown: '**Needs human review:** nothing beyond a normal review\n',
    hardStop: 'none',
    title: 'feat(slug): cap length at 60',
  });
  assert.equal(res.draft, false);
  assert.equal(res.blockedPrefix, false);
  assert.equal(res.needsHumanReviewLabel, false);
  assert.deepEqual(res.createFlags, []);
  assert.deepEqual(res.editLabelFlag, ['--remove-label', 'needs-human-review']);
  assert.equal(res.title, 'feat(slug): cap length at 60');
});

test('computePrFlags: unattended hard stop produces [BLOCKED] draft with label', () => {
  const res = computePrFlags({
    bodyMarkdown: '**Needs human review:** failing test on main\n',
    hardStop: 'unattended-blocked',
    title: 'feat(slug): cap length at 60',
  });
  assert.equal(res.draft, true);
  assert.equal(res.blockedPrefix, true);
  assert.equal(res.needsHumanReviewLabel, true);
  assert.deepEqual(res.createFlags, ['--draft', '--label', 'needs-human-review']);
  assert.equal(res.title, '[BLOCKED] feat(slug): cap length at 60');
});

test('computePrFlags: attended proceed produces draft WITHOUT [BLOCKED] and WITH label', () => {
  const res = computePrFlags({
    bodyMarkdown: '**Needs human review:** tests failing, author chose to proceed\n',
    hardStop: 'attended-proceed',
    title: 'feat(slug): cap length at 60',
  });
  assert.equal(res.draft, true);
  assert.equal(res.blockedPrefix, false);
  assert.equal(res.needsHumanReviewLabel, true);
  assert.deepEqual(res.createFlags, ['--draft', '--label', 'needs-human-review']);
  assert.equal(res.title, 'feat(slug): cap length at 60');
});

test('computePrFlags: existing critical security (not a hard stop) opens ready PR with label', () => {
  const res = computePrFlags({
    bodyMarkdown:
      '**Needs human review:** an existing issue needs your attention, details in the ship report\n',
    hardStop: 'none',
    title: 'feat: add banner',
  });
  assert.equal(res.draft, false);
  assert.equal(res.blockedPrefix, false);
  assert.equal(res.needsHumanReviewLabel, true);
  assert.deepEqual(res.createFlags, ['--label', 'needs-human-review']);
});

test('computePrFlags: --triage-failed requires a hard-stop mode and never returns draft: no', () => {
  assert.throws(
    () =>
      computePrFlags({
        bodyMarkdown: '**Needs human review:** triage failed twice, nothing graded the 3 raw findings\n',
        hardStop: 'none',
        triageFailed: true,
        title: 'feat: add banner',
      }),
    /--triage-failed is a hard stop/
  );
  assert.equal(shipContextMain(['flags', '--triage-failed']), 2);

  const unattended = computePrFlags({
    bodyMarkdown: '**Needs human review:** triage failed twice, nothing graded the 3 raw findings\n',
    hardStop: 'unattended-blocked',
    triageFailed: true,
    title: 'feat: add banner',
  });
  assert.equal(unattended.draft, true);
  assert.equal(unattended.blockedPrefix, true);
  assert.equal(unattended.title, '[BLOCKED] feat: add banner');
  assert.deepEqual(unattended.createFlags, ['--draft', '--label', 'needs-human-review']);

  const attended = computePrFlags({
    bodyMarkdown: '**Needs human review:** triage failed twice, nothing graded the 3 raw findings\n',
    hardStop: 'attended-proceed',
    triageFailed: true,
    title: 'feat: add banner',
  });
  assert.equal(attended.draft, true);
  assert.equal(attended.blockedPrefix, false);
  assert.equal(attended.title, 'feat: add banner');
});

test('inspectDiff: detects simplify requirement, harness files, and nested AGENTS.md for tests', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ship-ctx-git-'));
  try {
    const git = (args) => execFileSync('git', args, { cwd: tmp, stdio: 'pipe' });
    git(['init', '-b', 'main']);
    git(['config', 'user.email', 'test@example.com']);
    git(['config', 'user.name', 'Test']);

    fs.mkdirSync(path.join(tmp, 'packages/api/src'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'packages/web/src'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'AGENTS.md'), 'Run npm run test:root\n');
    fs.writeFileSync(path.join(tmp, 'packages/api/AGENTS.md'), 'Run npm run test:api\n');
    fs.writeFileSync(path.join(tmp, 'packages/web/AGENTS.md'), 'Run npm run test:web\n');
    fs.writeFileSync(path.join(tmp, 'packages/api/src/index.js'), 'module.exports = 1;\n');
    fs.writeFileSync(path.join(tmp, 'README.md'), '# Repo\n');
    git(['add', '.']);
    git(['commit', '-m', 'chore: init']);

    // Docs-only branch
    git(['checkout', '-b', 'docs/readme']);
    fs.writeFileSync(path.join(tmp, 'README.md'), '# Repo\nUpdated\n');
    git(['add', 'README.md']);
    git(['commit', '-m', 'docs: update readme']);
    const docsInfo = inspectDiff(tmp, 'main');
    assert.equal(docsInfo.simplifyRequired, false);
    assert.equal(docsInfo.simplifySkipReason, 'Skipped — docs-only diff');
    assert.deepEqual(docsInfo.changedHarnessFiles, []);
    assert.deepEqual(docsInfo.instructionFilesForTests, ['AGENTS.md']);

    // Code + harness branch under packages/api/
    git(['checkout', 'main']);
    git(['checkout', '-b', 'feat/api-change']);
    fs.writeFileSync(path.join(tmp, 'packages/api/src/index.js'), 'module.exports = 2;\n');
    fs.writeFileSync(path.join(tmp, 'AGENTS.md'), 'Run npm run test:root\n# note\n');
    git(['add', 'packages/api/src/index.js', 'AGENTS.md']);
    git(['commit', '-m', 'feat(api): bump export']);

    const apiInfo = inspectDiff(tmp, 'main');
    assert.equal(apiInfo.simplifyRequired, true);
    assert.deepEqual(apiInfo.changedHarnessFiles, ['AGENTS.md']);
    assert.deepEqual(apiInfo.instructionFilesForTests, [
      'AGENTS.md',
      'packages/api/AGENTS.md',
    ]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// Each skill ships self-contained, so these tables and isHarnessFile are copied
// from pr-description's scripts rather than imported. Fail when the copies drift.
test('sync: shared tables and isHarnessFile match pr-description copies', () => {
  const prDir = path.join(__dirname, '..', '..', 'pr-description', 'scripts');
  const prBody = require(path.join(prDir, 'check-pr-body'));
  const prRisk = require(path.join(prDir, 'verify-risk-level'));
  const triage = require('./validate-triage');
  const shipContext = require('./ship-context');

  assert.deepEqual(triage.SOURCE_TO_GATE, prBody.SOURCE_TO_GATE);
  assert.deepEqual([...triage.SECURITY_SOURCES].sort(), [...prBody.SECURITY_SOURCES].sort());
  assert.deepEqual([...triage.REVIEWING_GATES].sort(), [...prBody.REVIEWING_GATES].sort());
  assert.deepEqual(triage.SEVERITY_RANK, prRisk.SEVERITY_RANK);
  assert.equal(shipContext.isHarnessFile.toString(), prBody.isHarnessFile.toString());
});
