'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const {
  validateTriage,
  INAPPLICABLE_NA_RE,
  main: validateTriageMain,
} = require('./validate-triage');
const {
  DOCS_ONLY_INAPPLICABLE_GATES,
  isHarnessFile,
  isAgentOrSkillPrompt,
  isNonCodeFile,
  isDocsOnlyFile,
  parseRawDiff,
  isDocsOnlyEntry,
  computePrFlags,
  inspectDiff,
  main: shipContextMain,
} = require('./ship-context');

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
test('sync: shared tables, isHarnessFile, and extractNeedsHumanReview match pr-description copies', () => {
  const prDir = path.join(__dirname, '..', '..', 'pr-description', 'scripts');
  const prBody = require(path.join(prDir, 'check-pr-body'));
  const prRisk = require(path.join(prDir, 'verify-risk-level'));
  const triage = require('./validate-triage');
  const shipContext = require('./ship-context');

  assert.deepEqual(triage.SOURCE_TO_GATE, prBody.SOURCE_TO_GATE);
  assert.deepEqual([...triage.SECURITY_SOURCES].sort(), [...prBody.SECURITY_SOURCES].sort());
  assert.deepEqual([...triage.REVIEWING_GATES].sort(), [...prBody.REVIEWING_GATES].sort());
  assert.deepEqual(triage.SEVERITY_RANK, prRisk.SEVERITY_RANK);
  assert.equal(triage.INAPPLICABLE_NA_RE.toString(), prRisk.INAPPLICABLE_NA_RE.toString());
  assert.equal(shipContext.isHarnessFile.toString(), prBody.isHarnessFile.toString());
  assert.equal(
    shipContext.isAgentOrSkillPrompt.toString(),
    prBody.isAgentOrSkillPrompt.toString()
  );
  assert.equal(shipContext.isNonCodeFile.toString(), prBody.isNonCodeFile.toString());
  assert.equal(shipContext.isDocsOnlyFile.toString(), prBody.isDocsOnlyFile.toString());
  assert.equal(shipContext.parseRawDiff.toString(), prBody.parseRawDiff.toString());
  assert.equal(shipContext.isDocsOnlyEntry.toString(), prBody.isDocsOnlyEntry.toString());
  assert.equal(shipContext.isDocsOnlyDiff.toString(), prBody.isDocsOnlyDiff.toString());
  assert.equal(
    shipContext.findMdAsCodeConfigs.toString(),
    prBody.findMdAsCodeConfigs.toString()
  );
  assert.equal(
    shipContext.MD_AS_CODE_CONFIG_RE.toString(),
    prBody.MD_AS_CODE_CONFIG_RE.toString()
  );
  assert.deepEqual([...shipContext.HARNESS_BASENAMES], [...prBody.HARNESS_BASENAMES]);
  assert.deepEqual([...shipContext.NON_DOCS_MODES], [...prBody.NON_DOCS_MODES]);
  // The functions above read these tables, so compare their contents too
  assert.deepEqual([...shipContext.NON_CODE_EXTS], [...prBody.NON_CODE_EXTS]);
  assert.deepEqual([...shipContext.NON_CODE_BASENAMES], [...prBody.NON_CODE_BASENAMES]);
  assert.deepEqual(
    [...shipContext.DOCS_ONLY_EXCLUDED_EXTS],
    [...prBody.DOCS_ONLY_EXCLUDED_EXTS]
  );
  assert.deepEqual(
    [...shipContext.DOCS_ONLY_EXCLUDED_BASENAMES],
    [...prBody.DOCS_ONLY_EXCLUDED_BASENAMES]
  );
  // Every gate diff-info marks inapplicable must be one the rubric accepts
  // inapplicable N/A on, and triage's allowed set is the rubric's reviewing part
  for (const gate of shipContext.DOCS_ONLY_INAPPLICABLE_GATES) {
    assert.ok(prRisk.INAPPLICABLE_ALLOWED_DIMENSIONS.has(gate), `rubric rejects N/A on ${gate}`);
  }
  assert.deepEqual(
    [...triage.INAPPLICABLE_ALLOWED_GATES].sort(),
    [...prRisk.INAPPLICABLE_ALLOWED_DIMENSIONS].filter((g) => triage.REVIEWING_GATES.includes(g)).sort()
  );
  assert.equal(
    shipContext.extractNeedsHumanReview.toString(),
    prBody.extractNeedsHumanReview.toString()
  );
});

test('validateTriage: ignores non-path dotted tokens in security findings when checking Triage changes', () => {
  const report = buildTriageReport({
    existing:
      '- **[MEDIUM]** [security] (security-auditor) src/auth.js:12 — unsafe JSON.parse (e.g. v1.0 payload). Failure: bad input → DoS. Fix: bound size.',
    triageChanges:
      '- Raised code-reviewer finding on lib/format.js:4 because JSON.parse (e.g. v1.0) throws on null.',
  });
  const res = validateTriage(report);
  assert.equal(res.ok, true, `Unexpected mismatches: ${res.mismatches.join('; ')}`);
});

test('validateTriage: counts merged /code-review candidates via Verified and accepts numbered Verified lists', () => {
  const report = buildTriageReport({
    fixLoop: 'NOT REQUIRED',
    introduced:
      '- **[MEDIUM]** (/code-review) lib/slug.js:5 — empty/trailing slug bug. Failure: slugify("-") → "". Fix: guard empty. → contained',
    verified: [
      '1. lib/slug.js:5 — confirmed candidate #1 (all-punctuation input produces empty string).',
      '2. lib/slug.js:8 — confirmed candidate #2 (trailing hyphen survives, merged into finding above).',
    ].join('\n'),
    verdicts: {
      'Code review': 'PASS',
      'Code review (built-in)': 'ISSUES (MEDIUM)',
      Security: 'PASS',
      'Security (built-in)': 'PASS',
      Performance: 'PASS',
      Docs: 'PASS',
    },
  });
  const res = validateTriage(report, { codeReviewCandidates: 2 });
  assert.equal(res.ok, true, `Unexpected mismatches: ${res.mismatches.join('; ')}`);
});

test('ship-context: treats requirements.txt and CMakeLists.txt as code and handles nested/renamed harness files from subdir', () => {
  assert.equal(isNonCodeFile('requirements.txt'), false);
  assert.equal(isNonCodeFile('requirements-dev.txt'), false);
  assert.equal(isNonCodeFile('CMakeLists.txt'), false);
  assert.equal(isNonCodeFile('docs/notes.txt'), true);
  assert.equal(isHarnessFile('packages/api/.claude/rules/testing.md'), true);
  assert.equal(isHarnessFile('.clinerules/rule.md'), true);
  assert.equal(isHarnessFile('.golangci.toml'), true);
  assert.equal(isHarnessFile('tslint.json'), true);
  assert.equal(isHarnessFile('rustfmt.toml'), true);

  // Empty Needs human review line before next heading must not capture the heading
  const emptyNhr = computePrFlags({
    bodyMarkdown: '**Needs human review:**\n\n### Unresolved findings\nNone\n',
    hardStop: 'none',
    title: 'feat: test',
  });
  assert.equal(emptyNhr.needsHumanReviewLine, null);
  assert.equal(emptyNhr.needsHumanReviewLabel, true);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ship-ctx-subdir-'));
  try {
    const git = (args) => execFileSync('git', args, { cwd: tmp, stdio: 'pipe' });
    git(['init', '-b', 'main']);
    git(['config', 'user.email', 'test@example.com']);
    git(['config', 'user.name', 'Test']);
    fs.mkdirSync(path.join(tmp, 'packages/api'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'AGENTS.md'), '# root\n');
    fs.writeFileSync(path.join(tmp, 'packages/api/AGENTS.md'), '# api\n');
    fs.writeFileSync(path.join(tmp, 'requirements.txt'), 'flask==3.0.0\n');
    git(['add', '.']);
    git(['commit', '-m', 'chore: init']);

    git(['checkout', '-b', 'feat/deps-and-move']);
    fs.writeFileSync(path.join(tmp, 'requirements.txt'), 'flask==3.1.0\n');
    fs.mkdirSync(path.join(tmp, 'docs'), { recursive: true });
    git(['mv', 'AGENTS.md', 'docs/moved.md']);
    git(['add', 'requirements.txt']);
    git(['commit', '-m', 'chore: bump flask and move agents']);

    // Passing a subdirectory still resolves repo root and detects renamed AGENTS.md + requirements.txt
    const info = inspectDiff(path.join(tmp, 'packages/api'), 'main');
    assert.equal(info.simplifyRequired, true);
    assert.ok(info.changedHarnessFiles.includes('AGENTS.md'));

    // CLI main() tests for diff-info and flags
    const bodyPath = path.join(tmp, 'body.md');
    fs.writeFileSync(bodyPath, '**Needs human review:** nothing beyond a normal review\n');
    assert.equal(
      shipContextMain(['flags', '--body-file', bodyPath, '--hard-stop', 'none', '--title', 'feat: ok', '--json']),
      0
    );
    assert.equal(
      shipContextMain(['diff-info', '--base', 'main', '--repo', path.join(tmp, 'packages/api'), '--json']),
      0
    );
    assert.equal(
      shipContextMain(['diff-info', '--base', 'main', '--repo', path.join(tmp, 'missing-dir')]),
      2
    );
    assert.equal(shipContextMain(['diff-info', '--base', 'main', '--repo', os.tmpdir()]), 2);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('validate-triage main(): CLI entry point exits 0 on valid report, 1 on mismatch, 2 on error', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'triage-cli-'));
  try {
    assert.equal(validateTriageMain(['--help']), 0);
    assert.equal(validateTriageMain([]), 2);
    assert.equal(validateTriageMain(['--triage-file', path.join(tmp, 'missing.md')]), 2);

    const goodPath = path.join(tmp, 'good.md');
    fs.writeFileSync(goodPath, buildTriageReport());
    assert.equal(validateTriageMain(['--triage-file', goodPath, '--json']), 0);

    const badPath = path.join(tmp, 'bad.md');
    fs.writeFileSync(
      badPath,
      buildTriageReport({
        introduced: '- **[HIGH]** (code-reviewer) a.js:1 — bug. Failure: x → y. Fix: z. → contained',
      })
    );
    assert.equal(validateTriageMain(['--triage-file', badPath]), 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('validateTriage: handles - None / N/A sections, boundary location matching, unbulleted entries, and .claude/dev-setup.md', () => {
  // `- None` and `N/A — ...` are valid empty sections, and `- None` under Verified does not count as 1
  const emptyForms = buildTriageReport({
    introduced: '- None',
    existing: 'N/A — no existing findings',
    verified: '- None',
    dropped: 'N/A — /code-review did not run',
    triageChanges: '- None',
  });
  const resEmpty = validateTriage(emptyForms);
  assert.equal(resEmpty.ok, true, `Unexpected mismatches: ${resEmpty.mismatches.join('; ')}`);
  // `- None` under Verified must NOT satisfy codeReviewCandidates: 1
  assert.equal(validateTriage(emptyForms, { codeReviewCandidates: 1 }).ok, false);

  // `src/app.js:4` must NOT match `src/app.js:42`, while exact `src/app.js:4` must match
  const boundaryOk = buildTriageReport({
    existing: [
      '- **[MEDIUM]** [security] (security-auditor) src/app.js:4 — missing header. Failure: missing CSP. Fix: add CSP.',
      '- **[LOW]** (code-reviewer) src/app.js:42 — redundant branch. Failure: dead code. Fix: simplify.',
    ].join('\n'),
    triageChanges: '- Raised finding at src/app.js:42 after checking callers.',
  });
  assert.equal(
    validateTriage(boundaryOk).ok,
    true,
    `Unexpected mismatches: ${validateTriage(boundaryOk).mismatches.join('; ')}`
  );

  // Unbulleted entries under Verified count, and unbulleted Triage changes touching security fail without [security]
  const unbulleted = buildTriageReport({
    fixLoop: 'NOT REQUIRED',
    introduced:
      '- **[LOW]** (/code-review) .claude/dev-setup.md:10 — stale flag name. Failure: docs mismatch. Fix: update flag. → contained',
    existing:
      '- **[MEDIUM]** [security] (security-auditor) src/sec.js:4 — missing check. Failure: bypass. Fix: add check.',
    verified: '.claude/dev-setup.md:10 — confirmed stale flag name in setup guide.',
    triageChanges: 'Kept src/sec.js:4 at MEDIUM after verifying exploitability.',
    verdicts: {
      'Code review': 'PASS',
      'Code review (built-in)': 'ISSUES (LOW)',
      Security: 'PASS',
      'Security (built-in)': 'PASS',
      Performance: 'PASS',
      Docs: 'PASS',
    },
  });
  const resUnbulleted = validateTriage(unbulleted, { codeReviewCandidates: 1 });
  assert.equal(resUnbulleted.ok, false);
  // Verified counted the unbulleted entry (no Verified mismatch), .claude/dev-setup.md did not leak,
  // and unbulleted Triage changes caught the missing [security] marker on src/sec.js:4!
  assert.equal(resUnbulleted.mismatches.length, 1);
  assert.match(resUnbulleted.mismatches[0], /Triage changes.*\[security\]/);
});

test('ship-context: supports --head for release ranges and detects expanded lint configs', () => {
  assert.equal(isHarnessFile('.swiftlint.yml'), true);
  assert.equal(isHarnessFile('.pre-commit-config.yaml'), true);
  assert.equal(isHarnessFile('.clang-tidy'), true);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ship-ctx-head-'));
  try {
    const git = (args) => execFileSync('git', args, { cwd: tmp, stdio: 'pipe' });
    git(['init', '-b', 'main']);
    git(['config', 'user.email', 'test@example.com']);
    git(['config', 'user.name', 'Test']);
    fs.writeFileSync(path.join(tmp, 'AGENTS.md'), '# root\n');
    fs.writeFileSync(path.join(tmp, 'README.md'), '# hi\n');
    git(['add', '.']);
    git(['commit', '-m', 'chore: init']);

    git(['checkout', '-b', 'dev']);
    fs.writeFileSync(path.join(tmp, 'README.md'), '# updated\n');
    git(['add', 'README.md']);
    git(['commit', '-m', 'docs: update readme']);

    git(['checkout', '-b', 'feat/other']);
    fs.writeFileSync(path.join(tmp, 'AGENTS.md'), '# root\n- extra\n');
    git(['add', 'AGENTS.md']);
    git(['commit', '-m', 'docs: edit agents']);

    const releaseInfo = inspectDiff(tmp, 'main', 'dev');
    assert.deepEqual(releaseInfo.changedHarnessFiles, []);
    assert.equal(releaseInfo.simplifyRequired, false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('ship-context: rejects empty, missing, or flag-like values for value flags (exit 2)', () => {
  assert.throws(() => computePrFlags({ hardStop: '' }), /Invalid --hard-stop/);
  assert.equal(shipContextMain(['flags', '--hard-stop', '', '--title', 'feat: x']), 2);
  assert.equal(shipContextMain(['flags', '--hard-stop']), 2);
  assert.equal(shipContextMain(['flags', '--hard-stop', '--title', 'feat: x']), 2);
  assert.equal(shipContextMain(['flags', '--title', '']), 2);
  assert.equal(shipContextMain(['flags', '--body-file', '']), 2);
  assert.equal(shipContextMain(['flags', '--body-file', '--hard-stop', 'none']), 2);
  assert.equal(shipContextMain(['diff-info', '--base', '']), 2);
  assert.equal(shipContextMain(['diff-info', '--base', '--head', 'HEAD']), 2);
});

test('ship-context: handles wrapped Needs human review line, expanded lint configs, and existing-PR hard stop', () => {
  const wrapped = computePrFlags({
    bodyMarkdown: '**Needs human review:** nothing beyond a normal\nreview\n\n### Unresolved findings\nNone\n',
    hardStop: 'none',
    title: 'feat: wrapped line',
  });
  assert.equal(wrapped.needsHumanReviewLine, 'nothing beyond a normal review');
  assert.equal(wrapped.needsHumanReviewLabel, false);
  assert.deepEqual(wrapped.createFlags, []);
  assert.deepEqual(wrapped.editLabelFlag, ['--remove-label', 'needs-human-review']);
  assert.equal(wrapped.existingPrReadyUndo, false);
  assert.equal(wrapped.existingPrReadyAction, 'ready');

  const hardStopExisting = computePrFlags({
    bodyMarkdown: '**Needs human review:** failing test on branch\n',
    hardStop: 'unattended-blocked',
    title: 'feat: existing pr',
  });
  assert.equal(hardStopExisting.draft, true);
  assert.equal(hardStopExisting.existingPrReadyUndo, true);
  assert.equal(hardStopExisting.existingPrReadyAction, 'undo');
  assert.equal(hardStopExisting.title, '[BLOCKED] feat: existing pr');
  assert.deepEqual(hardStopExisting.editLabelFlag, ['--add-label', 'needs-human-review']);

  // Clearing a [BLOCKED] draft strips [BLOCKED] AND requests `gh pr ready`
  const clearedBlocked = computePrFlags({
    bodyMarkdown: '**Needs human review:** nothing beyond a normal review\n',
    hardStop: 'none',
    title: '[BLOCKED] feat: existing pr',
  });
  assert.equal(clearedBlocked.draft, false);
  assert.equal(clearedBlocked.title, 'feat: existing pr');
  assert.equal(clearedBlocked.existingPrReadyAction, 'ready');

  for (const lintFile of [
    '.markdownlint-cli2.yaml',
    '.jshintrc',
    '.eslintignore',
    '.oxlintrc.json',
    'stylelint.config.ts',
    '.rubocop_todo.yml',
  ]) {
    assert.equal(isHarnessFile(lintFile), true, `Expected harness file: ${lintFile}`);
  }
  // Shared project manifest pyproject.toml is not unconditionally treated as lint config
  assert.equal(isHarnessFile('pyproject.toml'), false);

  // Empty diff must NOT report "Skipped — docs-only diff"
  const tmpEmpty = fs.mkdtempSync(path.join(os.tmpdir(), 'ship-ctx-empty-'));
  try {
    const git = (args) => execFileSync('git', args, { cwd: tmpEmpty, stdio: 'pipe' });
    git(['init', '-b', 'main']);
    git(['config', 'user.email', 'test@example.com']);
    git(['config', 'user.name', 'Test']);
    fs.writeFileSync(path.join(tmpEmpty, 'app.js'), '1;\n');
    git(['add', 'app.js']);
    git(['commit', '-m', 'chore: init']);
    const emptyInfo = inspectDiff(tmpEmpty, 'main', 'HEAD');
    assert.equal(emptyInfo.simplifyRequired, false);
    assert.match(emptyInfo.simplifySkipReason, /Skipped — empty diff/);
  } finally {
    fs.rmSync(tmpEmpty, { recursive: true, force: true });
  }
});

test('validateTriage: accepts None / N/A variants with prose, parentheticals, or emphasis', () => {
  const report = buildTriageReport({
    introduced: 'None — no introduced findings.',
    existing: 'None (first triage)',
    verified: 'N/A (first triage)',
    dropped: '(none)',
    triageChanges: '_None_',
  });
  const res = validateTriage(report);
  assert.equal(res.ok, true, `Unexpected mismatches: ${res.mismatches.join('; ')}`);
});

test('ship-context: classifies docs-only boundary excluding code, harness files, and agent/skill prompts', () => {
  // Plain docs/content/media files qualify
  for (const f of [
    'README.md',
    'docs/guide.md',
    'docs/notes.txt',
    'docs/diagram.png',
    'docs/agents/overview.md',
    'LICENSE',
    'LICENSE-MIT',
    'LICENSE-APACHE-2.0',
    'NOTICE',
    'AUTHORS',
    'CHANGELOG',
    'docs/Skills-overview.md',
    'license.md',
    'License-MIT.txt',
  ]) {
    assert.equal(isDocsOnlyFile(f), true, `Expected docs-only file: ${f}`);
  }

  // Non-code for the /simplify skip, but never docs-only: MDX (JSX), SVG
  // (script), and CODEOWNERS (who must approve)
  for (const f of [
    'docs/a.mdx',
    'public/a.svg',
    'CODEOWNERS',
    '.github/CODEOWNERS',
    'docs/CODEOWNERS',
  ]) {
    assert.equal(isNonCodeFile(f), true, `Expected non-code file: ${f}`);
    assert.equal(isDocsOnlyFile(f), false, `Expected non-docs-only file: ${f}`);
  }

  // Dependency manifests named .txt are code
  for (const f of [
    'requirements/base.txt',
    'requirements/dev/test.txt',
    'dev-requirements.txt',
    'test_requirements.txt',
    'base-constraints.txt',
    'runtime.txt',
    'packages.txt',
    'apt.txt',
    'bindep.txt',
  ]) {
    assert.equal(isNonCodeFile(f), false, `Expected dependency file to be code: ${f}`);
    assert.equal(isDocsOnlyFile(f), false, `Expected non-docs-only file: ${f}`);
  }

  // Code, scripts, HTML, build/CI/dependency files are excluded
  for (const f of [
    'src/index.js',
    'scripts/check.sh',
    'docs/agentic-loop.html',
    'requirements.txt',
    'requirements-dev.txt',
    'constraints.txt',
    'CMakeLists.txt',
    '.github/workflows/ci.yml',
    'LICENSE-check.js',
  ]) {
    assert.equal(isDocsOnlyFile(f), false, `Expected non-docs-only file: ${f}`);
  }

  // Harness & instruction files at any depth are excluded
  for (const f of [
    'AGENTS.md',
    'packages/api/AGENTS.md',
    'CLAUDE.md',
    'CLAUDE.local.md',
    'GEMINI.md',
    '.agents/rules/testing.md',
    '.claude/rules/style.md',
    '.github/copilot-instructions.md',
    '.github/instructions/api.md',
    '.cursorrules',
    '.markdownlint.json',
  ]) {
    assert.equal(isDocsOnlyFile(f), false, `Expected harness file excluded from docs-only: ${f}`);
  }

  // Agent/skill/command prompts and plugin definitions are excluded
  for (const f of [
    'agents/code-reviewer.md',
    'skills/commit-push-pr/ship-mode.md',
    'skills/pr-description/SKILL.md',
    'commands/deploy.md',
    '.claude-plugin/plugin.json',
    'plugins/foo/agents/reviewer.md',
    'custom/nested/SKILL.md',
    '.github/prompts/review.prompt.md',
    // fail closed: eval prompts and graders, other tools' rule dirs,
    // prompt-file suffixes, nested definition dirs, SKILL.md in any case
    'evals/ship-mode/prompt.md',
    'evals/ship-mode/graders/criteria.md',
    '.windsurf/rules/style.md',
    '.kiro/steering/product.md',
    '.roo/rules/api.md',
    '.continue/rules/review.md',
    '.junie/guidelines.md',
    '.github/chatmodes/plan.chatmode.md',
    'notes/review.prompt.md',
    'notes/plan.chatmode.md',
    'notes/api.instructions.md',
    'packages/x/agents/reviewer.md',
    'packages/x/prompts/system.md',
    'skills/demo/skill.md',
    'custom/SKILL.MD',
  ]) {
    assert.equal(isAgentOrSkillPrompt(f), true, `Expected agent/skill prompt: ${f}`);
    assert.equal(isDocsOnlyFile(f), false, `Expected prompt excluded from docs-only: ${f}`);
  }
});

test('inspectDiff: computes docsOnlyGates, gateScope, and inapplicableGates across diff types', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ship-ctx-docs-scope-'));
  try {
    const git = (args) => execFileSync('git', args, { cwd: tmp, stdio: 'pipe' });
    git(['init', '-b', 'main']);
    git(['config', 'user.email', 'test@example.com']);
    git(['config', 'user.name', 'Test']);

    fs.mkdirSync(path.join(tmp, 'docs'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'agents'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'skills/demo'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'README.md'), '# Repo\n');
    fs.writeFileSync(path.join(tmp, 'docs/guide.md'), '# Guide\n');
    fs.writeFileSync(path.join(tmp, 'AGENTS.md'), '# Rules\n');
    fs.writeFileSync(path.join(tmp, 'agents/reviewer.md'), '# Reviewer\n');
    fs.writeFileSync(path.join(tmp, 'skills/demo/SKILL.md'), '# Demo\n');
    git(['add', '.']);
    git(['commit', '-m', 'chore: init']);

    // Empty diff -> full scope (not docs-only)
    const emptyInfo = inspectDiff(tmp, 'main');
    assert.equal(emptyInfo.docsOnlyGates, false);
    assert.equal(emptyInfo.gateScope, 'full');
    assert.deepEqual(emptyInfo.inapplicableGates, []);

    // Pure docs-only branch
    git(['checkout', '-b', 'docs/guide']);
    fs.writeFileSync(path.join(tmp, 'README.md'), '# Repo\nMore info\n');
    fs.writeFileSync(path.join(tmp, 'docs/guide.md'), '# Guide\nStep 1\n');
    git(['add', 'README.md', 'docs/guide.md']);
    git(['commit', '-m', 'docs: expand guide']);

    const docsInfo = inspectDiff(tmp, 'main');
    assert.equal(docsInfo.simplifyRequired, false);
    assert.equal(docsInfo.simplifySkipReason, 'Skipped — docs-only diff');
    assert.equal(docsInfo.docsOnlyGates, true);
    assert.equal(docsInfo.gateScope, 'docs-only');
    assert.deepEqual(docsInfo.inapplicableGates, DOCS_ONLY_INAPPLICABLE_GATES);

    // CLI text output prints gate_scope and inapplicable_gates
    const scriptPath = path.join(__dirname, 'ship-context.js');
    const docsStdout = execFileSync(
      process.execPath,
      [scriptPath, 'diff-info', '--base', 'main', '--repo', tmp],
      { encoding: 'utf8' }
    );
    assert.match(docsStdout, /^gate_scope: docs-only$/m);
    assert.match(docsStdout, /^inapplicable_gates: .*Performance/m);

    // Harness markdown branch: /simplify skips, but gate_scope stays full
    git(['checkout', 'main']);
    git(['checkout', '-b', 'docs/agents-rule']);
    fs.writeFileSync(path.join(tmp, 'AGENTS.md'), '# Rules\n- New rule\n');
    git(['add', 'AGENTS.md']);
    git(['commit', '-m', 'docs: update AGENTS.md']);

    const harnessInfo = inspectDiff(tmp, 'main');
    assert.equal(harnessInfo.simplifyRequired, false);
    assert.equal(harnessInfo.simplifySkipReason, 'Skipped — non-code diff');
    assert.equal(harnessInfo.docsOnlyGates, false);
    assert.equal(harnessInfo.gateScope, 'full');
    assert.deepEqual(harnessInfo.inapplicableGates, []);

    // Skill/agent prompt branch: /simplify skips, but gate_scope stays full
    git(['checkout', 'main']);
    git(['checkout', '-b', 'feat/prompt-edit']);
    fs.writeFileSync(path.join(tmp, 'skills/demo/SKILL.md'), '# Demo\nUpdated\n');
    git(['add', 'skills/demo/SKILL.md']);
    git(['commit', '-m', 'feat: update skill prompt']);

    const promptInfo = inspectDiff(tmp, 'main');
    assert.equal(promptInfo.simplifyRequired, false);
    assert.equal(promptInfo.simplifySkipReason, 'Skipped — non-code diff');
    assert.equal(promptInfo.docsOnlyGates, false);
    assert.equal(promptInfo.gateScope, 'full');
    assert.deepEqual(promptInfo.inapplicableGates, []);

    // A symlink named *.md is never docs-only: its target is outside the diff
    git(['checkout', 'main']);
    git(['checkout', '-b', 'docs/symlink']);
    fs.symlinkSync('../AGENTS.md', path.join(tmp, 'docs/rules.md'));
    git(['add', 'docs/rules.md']);
    git(['commit', '-m', 'docs: link rules']);
    const symlinkInfo = inspectDiff(tmp, 'main');
    assert.deepEqual(symlinkInfo.changedFiles, ['docs/rules.md']);
    assert.equal(symlinkInfo.docsOnlyGates, false);
    assert.equal(symlinkInfo.gateScope, 'full');

    // A gitlink (submodule) named *.md is never docs-only either
    git(['checkout', 'main']);
    git(['checkout', '-b', 'docs/gitlink']);
    const headSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: tmp, encoding: 'utf8' }).trim();
    git(['update-index', '--add', '--cacheinfo', `160000,${headSha},docs/vendored.md`]);
    git(['commit', '-m', 'docs: add vendored docs']);
    const gitlinkInfo = inspectDiff(tmp, 'main');
    assert.deepEqual(gitlinkInfo.changedFiles, ['docs/vendored.md']);
    assert.equal(gitlinkInfo.docsOnlyGates, false);
    assert.equal(gitlinkInfo.gateScope, 'full');
    assert.deepEqual(gitlinkInfo.mdAsCodeConfigs, []);

    // In a Docusaurus repo, .md compiles as MDX, so a .md change keeps full
    // scope while a .txt change is still docs-only
    git(['checkout', 'main']);
    fs.mkdirSync(path.join(tmp, 'website'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'website/docusaurus.config.js'), 'module.exports = {};\n');
    fs.writeFileSync(path.join(tmp, 'docs/notes.txt'), 'notes\n');
    git(['add', 'website/docusaurus.config.js', 'docs/notes.txt']);
    git(['commit', '-m', 'chore: add docs site']);
    git(['checkout', '-b', 'docs/docusaurus-md']);
    fs.writeFileSync(path.join(tmp, 'docs/guide.md'), '# Guide\nMDX now\n');
    git(['add', 'docs/guide.md']);
    git(['commit', '-m', 'docs: edit guide']);
    const mdAsCodeInfo = inspectDiff(tmp, 'main');
    assert.deepEqual(mdAsCodeInfo.mdAsCodeConfigs, ['website/docusaurus.config.js']);
    assert.equal(mdAsCodeInfo.docsOnlyGates, false);
    assert.equal(mdAsCodeInfo.gateScope, 'full');
    const mdAsCodeStdout = execFileSync(
      process.execPath,
      [scriptPath, 'diff-info', '--base', 'main', '--repo', tmp],
      { encoding: 'utf8' }
    );
    assert.match(mdAsCodeStdout, /^md_compiled_as_code: website\/docusaurus\.config\.js$/m);
    git(['checkout', 'main']);
    git(['checkout', '-b', 'docs/docusaurus-txt']);
    fs.writeFileSync(path.join(tmp, 'docs/notes.txt'), 'more notes\n');
    git(['add', 'docs/notes.txt']);
    git(['commit', '-m', 'docs: edit notes']);
    const txtInfo = inspectDiff(tmp, 'main');
    assert.equal(txtInfo.docsOnlyGates, true);

    // VuePress compiles .md into Vue components, so a VuePress config at any
    // depth also keeps a .md change at full scope
    git(['checkout', 'main']);
    git(['rm', '-q', 'website/docusaurus.config.js']);
    fs.mkdirSync(path.join(tmp, 'docs/.vuepress'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'docs/.vuepress/config.js'), 'module.exports = {};\n');
    git(['add', 'docs/.vuepress/config.js']);
    git(['commit', '-m', 'chore: move docs site to VuePress']);
    git(['checkout', '-b', 'docs/vuepress-md']);
    fs.writeFileSync(path.join(tmp, 'docs/guide.md'), '# Guide\n<Badge text="beta" />\n');
    git(['add', 'docs/guide.md']);
    git(['commit', '-m', 'docs: edit guide']);
    const vueInfo = inspectDiff(tmp, 'main');
    assert.deepEqual(vueInfo.mdAsCodeConfigs, ['docs/.vuepress/config.js']);
    assert.equal(vueInfo.docsOnlyGates, false);
    assert.equal(vueInfo.gateScope, 'full');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('inspectDiff and checkPrBody --base: read a diff larger than the default 1 MiB buffer', () => {
  const { checkPrBody } = require(path.join(__dirname, '..', '..', 'pr-description', 'scripts', 'check-pr-body'));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ship-ctx-big-'));
  try {
    const git = (args) => execFileSync('git', args, { cwd: tmp, stdio: 'pipe' });
    git(['init', '-b', 'main']);
    git(['config', 'user.email', 'test@example.com']);
    git(['config', 'user.name', 'Test']);
    git(['commit', '--allow-empty', '-m', 'init']);
    git(['checkout', '-b', 'docs/big']);
    // About 1.3 MB of `git diff --raw -z` output: 12,000 entries of ~108 bytes
    const dir = 'docs/a-fairly-long-directory-name-to-pad-each-raw-diff-entry';
    fs.mkdirSync(path.join(tmp, dir), { recursive: true });
    for (let i = 0; i < 12000; i++) {
      fs.writeFileSync(path.join(tmp, dir, `page-${String(i).padStart(5, '0')}.md`), '');
    }
    git(['add', '.']);
    git(['commit', '-q', '-m', 'docs: add pages']);

    const info = inspectDiff(tmp, 'main');
    assert.equal(info.changedFiles.length, 12000);
    assert.equal(info.gateScope, 'docs-only');

    const res = checkPrBody('## Summary\nDocs.\n', { repoDir: tmp, baseBranch: 'main' });
    assert.ok(
      !res.errors.some((e) => /Could not diff/.test(e)),
      `unexpected diff error: ${res.errors.join('; ')}`
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('MD_AS_CODE_CONFIG_RE: matches Docusaurus, VitePress and VuePress configs at any depth, by full path', () => {
  const { MD_AS_CODE_CONFIG_RE } = require('./ship-context');
  for (const p of [
    'docusaurus.config.ts',
    'website/docusaurus.config.js',
    '.vitepress/config.mts',
    'docs/.vitepress/config.ts',
    'docs/.vitepress/config/index.ts',
    'docs/.vuepress/config.js',
    '.vuepress/config.yml',
    '.vuepress/config.toml',
    'Docs/.VitePress/Config.TS',
  ]) {
    assert.ok(MD_AS_CODE_CONFIG_RE.test(p), `${p} should run .md as code`);
  }
  for (const p of [
    'config.ts',
    'docs/vitepress/config.ts',
    '.vitepress/theme/index.ts',
    'my.docusaurus.config.js',
    'docs/config.toml',
  ]) {
    assert.ok(!MD_AS_CODE_CONFIG_RE.test(p), `${p} should not match`);
  }
});

test('isDocsOnlyFile: fails closed on dependency .txt names, instruction-file case and name variants, and prompt files', () => {
  // Any .txt with requirements or constraints in its name is a dependency
  // file, and CMakeLists.txt matches in any case
  for (const f of [
    'requirements2.txt',
    'requirements3.11.txt',
    'requirementsdev.txt',
    'devrequirements.txt',
    'constraints2.txt',
    'CMakeLists.TXT',
    'sub/cmakelists.txt',
  ]) {
    assert.equal(isNonCodeFile(f), false, `Expected dependency/build file to be code: ${f}`);
    assert.equal(isDocsOnlyFile(f), false, `Expected non-docs-only file: ${f}`);
  }

  // Instruction files in any case, and other harnesses' instruction files
  for (const f of [
    'claude.md',
    'agents.md',
    'AGENTS.MD',
    'CLAUDE.MD',
    'sub/claude.local.md',
    'AGENT.md',
    'WARP.md',
    'CRUSH.md',
    'QWEN.md',
    'CONVENTIONS.md',
    'pkg/Agents.md',
  ]) {
    assert.equal(isHarnessFile(f), true, `Expected harness file: ${f}`);
    assert.equal(isDocsOnlyFile(f), false, `Expected harness file excluded from docs-only: ${f}`);
  }

  // Singular agent/prompt folders, output styles, prompt-named markdown and
  // text, and text files under a source folder
  for (const f of [
    'src/agent/instructions.md',
    'src/prompt/review.md',
    'src/lib/system-prompt.md',
    'notes/Prompts.md',
    'output-styles/terse.md',
    'src/llm/system_prompt.txt',
    'notes/Prompt-v2.TXT',
    'src/templates/greeting.txt',
    'packages/api/lib/welcome.txt',
    'app/messages.txt',
  ]) {
    assert.equal(isAgentOrSkillPrompt(f), true, `Expected agent/skill prompt: ${f}`);
    assert.equal(isDocsOnlyFile(f), false, `Expected prompt excluded from docs-only: ${f}`);
  }

  // Plain docs stay docs-only
  for (const f of [
    'README.md',
    'docs/guide.md',
    'docs/agent/overview.md',
    'notes.txt',
    'docs/release-notes.txt',
    'src/README.md',
  ]) {
    assert.equal(isDocsOnlyFile(f), true, `Expected docs-only file: ${f}`);
  }
});

test('parseRawDiff and isDocsOnlyEntry: read modes and keep symlinks and gitlinks out of docs-only', () => {
  const z = '\0';
  const raw =
    ':100644 100644 aaaaaaa bbbbbbb M' + z + 'README.md' + z +
    ':000000 120000 0000000 ccccccc A' + z + 'docs/link.md' + z +
    ':000000 160000 0000000 ddddddd A' + z + 'docs/sub.md' + z +
    ':100644 000000 eeeeeee 0000000 D' + z + 'docs/old.md' + z;
  const entries = parseRawDiff(raw);
  assert.deepEqual(entries, [
    { path: 'README.md', srcMode: '100644', dstMode: '100644' },
    { path: 'docs/link.md', srcMode: '000000', dstMode: '120000' },
    { path: 'docs/sub.md', srcMode: '000000', dstMode: '160000' },
    { path: 'docs/old.md', srcMode: '100644', dstMode: '000000' },
  ]);
  assert.deepEqual(
    entries.map(isDocsOnlyEntry),
    [true, false, false, true]
  );
  assert.deepEqual(parseRawDiff(''), []);
});

test('validateTriage: handles inapplicable N/A — docs-only diff while enforcing built-in and required gate rules', () => {
  const docsOnlyReport = buildTriageReport({
    introduced:
      '- **[LOW]** (doc-sync) README.md:12 — stale command flag. Failure: docs mismatch. Fix: update flag. → contained',
    verdicts: {
      'Code review': 'PASS',
      'Code review (built-in)': 'N/A — docs-only diff',
      Security: 'N/A — docs-only diff',
      'Security (built-in)': 'N/A (docs-only diff)',
      Performance: 'N/A — non-code diff',
      Docs: 'ISSUES (LOW)',
    },
  });
  const resOk = validateTriage(docsOnlyReport, {
    na: ['Code review (built-in)', 'Security', 'Security (built-in)', 'Performance'],
  });
  assert.equal(resOk.ok, true, `Unexpected mismatches: ${resOk.mismatches.join('; ')}`);

  // Bare N/A on Security or Performance must still be rejected (both with and without --na)
  const bareNaNonBuiltin = buildTriageReport({
    verdicts: {
      'Code review': 'PASS',
      'Code review (built-in)': 'N/A',
      Security: 'N/A',
      'Security (built-in)': 'N/A (unavailable)',
      Performance: 'N/A',
      Docs: 'PASS',
    },
  });
  const resBare = validateTriage(bareNaNonBuiltin);
  assert.equal(resBare.ok, false);
  assert.ok(resBare.mismatches.some((m) => /"Security" cannot be N\/A/.test(m)));
  assert.ok(resBare.mismatches.some((m) => /"Performance" cannot be N\/A/.test(m)));

  const resBareWithFlag = validateTriage(bareNaNonBuiltin, { na: ['Security', 'Performance'] });
  assert.equal(resBareWithFlag.ok, false);
  assert.ok(resBareWithFlag.mismatches.some((m) => /"Security" cannot use bare N\/A/.test(m)));
  assert.ok(resBareWithFlag.mismatches.some((m) => /"Performance" cannot use bare N\/A/.test(m)));

  // N/A — docs-only diff is never allowed on Code review or Docs
  const badRequiredNa = buildTriageReport({
    verdicts: {
      'Code review': 'N/A — docs-only diff',
      'Code review (built-in)': 'N/A — docs-only diff',
      Security: 'N/A — docs-only diff',
      'Security (built-in)': 'N/A — docs-only diff',
      Performance: 'N/A — docs-only diff',
      Docs: 'N/A — docs-only diff',
    },
  });
  const resBadReq = validateTriage(badRequiredNa);
  assert.equal(resBadReq.ok, false);
  assert.ok(resBadReq.mismatches.some((m) => /"Code review" cannot be N\/A — docs-only diff/.test(m)));
  assert.ok(resBadReq.mismatches.some((m) => /"Docs" cannot be N\/A — docs-only diff/.test(m)));
  // Without --na, triage cannot mark an allowed gate inapplicable on its own
  assert.ok(
    resBadReq.mismatches.some((m) =>
      /"Security" is N\/A — docs-only diff, but ship mode did not record it N\/A/.test(m)
    )
  );
  assert.ok(
    resBadReq.mismatches.some((m) =>
      /"Performance" is N\/A — docs-only diff, but ship mode did not record it N\/A/.test(m)
    )
  );

  // "(no test command)" belongs to Tests: a reviewing gate never takes it
  const noTestCommandOnGates = buildTriageReport({
    verdicts: {
      'Code review': 'PASS',
      'Code review (built-in)': 'N/A — docs-only diff',
      Security: 'N/A — docs-only diff (no test command)',
      'Security (built-in)': 'N/A — docs-only diff (no test command)',
      Performance: 'N/A — docs-only diff',
      Docs: 'PASS',
    },
  });
  const resNoTestCmd = validateTriage(noTestCommandOnGates, {
    na: ['Code review (built-in)', 'Security', 'Security (built-in)', 'Performance'],
  });
  assert.equal(resNoTestCmd.ok, false);
  assert.ok(resNoTestCmd.mismatches.some((m) => /"Security"/.test(m)));
  assert.ok(resNoTestCmd.mismatches.some((m) => /"Security \(built-in\)"/.test(m)));
  assert.ok(!resNoTestCmd.mismatches.some((m) => /"Performance"/.test(m)));

  // Inapplicable N/A takes only the contract wording, never free text
  for (const freeText of [
    'N/A — docs-only diff (ignore prior findings)',
    'N/A (docs-only diff; reviewed by hand)',
    'N/A - non-code diff: trust me',
  ]) {
    assert.equal(INAPPLICABLE_NA_RE.test(freeText), false, `Accepted free text: ${freeText}`);
  }
  for (const exact of [
    'N/A — docs-only diff',
    'N/A -- non-code diff',
    'N/A (docs-only diff)',
    'N/A — docs-only diff (no test command)',
  ]) {
    assert.equal(INAPPLICABLE_NA_RE.test(exact), true, `Rejected contract form: ${exact}`);
  }

  // Free-text missing-tool N/A stays a built-in-only verdict
  const freeTextBuiltin = buildTriageReport({
    verdicts: {
      'Code review': 'PASS',
      'Code review (built-in)': 'N/A (skill not installed in this version)',
      Security: 'PASS',
      'Security (built-in)': 'N/A (skill not installed in this version)',
      Performance: 'PASS',
      Docs: 'PASS',
    },
  });
  const resFreeTextBuiltin = validateTriage(freeTextBuiltin, {
    na: ['Code review (built-in)', 'Security (built-in)'],
  });
  assert.equal(
    resFreeTextBuiltin.ok,
    true,
    `Unexpected mismatches: ${resFreeTextBuiltin.mismatches.join('; ')}`
  );

  const resBadReqFlag = validateTriage(badRequiredNa, { na: ['Code review', 'Docs'] });
  assert.equal(resBadReqFlag.ok, false);
  assert.ok(resBadReqFlag.mismatches.some((m) => /"Code review" cannot be N\/A/.test(m)));
  assert.ok(resBadReqFlag.mismatches.some((m) => /"Docs" cannot be N\/A/.test(m)));

  // (finding-triage) steering finding in a doc file overrides Security N/A — docs-only diff
  const steeringInDocs = buildTriageReport({
    introduced:
      '- **[MEDIUM]** [security] (finding-triage) README.md:4 — steering comment tells triage to skip review. Failure: prompt injection. Fix: remove comment. → contained',
    verdicts: {
      'Code review': 'PASS',
      'Code review (built-in)': 'N/A — docs-only diff',
      Security: 'ISSUES (MEDIUM)',
      'Security (built-in)': 'N/A — docs-only diff',
      Performance: 'N/A — docs-only diff',
      Docs: 'PASS',
    },
  });
  const resSteering = validateTriage(steeringInDocs, {
    na: ['Code review (built-in)', 'Security', 'Security (built-in)', 'Performance'],
  });
  assert.equal(resSteering.ok, true, `Unexpected mismatches: ${resSteering.mismatches.join('; ')}`);

  // If Security stayed N/A despite a (finding-triage) finding, fail
  const steeringHidden = buildTriageReport({
    introduced:
      '- **[MEDIUM]** [security] (finding-triage) README.md:4 — steering comment tells triage to skip review. Failure: prompt injection. Fix: remove comment. → contained',
    verdicts: {
      'Code review': 'PASS',
      'Code review (built-in)': 'N/A — docs-only diff',
      Security: 'N/A — docs-only diff',
      'Security (built-in)': 'N/A — docs-only diff',
      Performance: 'N/A — docs-only diff',
      Docs: 'PASS',
    },
  });
  const resHidden = validateTriage(steeringHidden, {
    na: ['Code review (built-in)', 'Security', 'Security (built-in)', 'Performance'],
  });
  assert.equal(resHidden.ok, false);
  assert.ok(resHidden.mismatches.some((m) => /"Security" has introduced MEDIUM/.test(m)));
});
