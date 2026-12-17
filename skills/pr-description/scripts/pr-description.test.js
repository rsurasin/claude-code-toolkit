'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const {
  computeRiskLevel,
  parsePrBodyRisk,
  main: verifyRiskMain,
} = require('./verify-risk-level');
const {
  isHarnessFile,
  scanForSecrets,
  extractNeedsHumanReview,
  checkPrBody,
  parseReviewFindings,
  main: checkPrBodyMain,
} = require('./check-pr-body');

function allPassGates(overrides = {}) {
  return {
    Tests: 'PASS',
    'Runtime verification': 'PASS',
    'Code review': 'PASS',
    'Code review (built-in)': 'PASS',
    'Security (built-in)': 'PASS',
    ...overrides,
  };
}

function buildPrBody({
  riskLevel = 'LOW',
  reversibility = 'Two-way door — revertible with `git revert`.',
  gates = allPassGates(),
  changes = '**New behavior:** Status endpoint returns JSON.',
  output = '```console\n$ node cli.js status --json\n{"state":"healthy","token":"<redacted>"}\n```',
  needsHumanReview = 'nothing beyond a normal review',
  unresolved = 'None',
} = {}) {
  return `## Summary

The CLI previously returned plain text even when \`--json\` was passed. This PR formats the output as JSON.

## Risk Assessment

**Risk Level: ${riskLevel}**

**Reversibility:** ${reversibility}

| Dimension | Verified By | Result |
|-----------|-------------|--------|
| Tests | \`node --test\` | ${gates['Tests']} |
| Runtime verification | repo verify | ${gates['Runtime verification']} |
| Code review | \`code-reviewer\` agent | ${gates['Code review']} |
| Code review (built-in) | \`/code-review\` skill | ${gates['Code review (built-in)']} |
| Security (built-in) | \`/security-review\` skill | ${gates['Security (built-in)']} |

All gates ran clean on the final commit.

## Changes

${changes}

### CLI
- Added \`--json\` flag to \`status\` command.

## Testing

1. Run \`node --test\`
2. Run \`node cli.js status --json\`

## Screenshots / Output

${output}

## Notes for Reviewers

**Needs human review:** ${needsHumanReview}

### Unresolved findings

${unresolved}

## Checklist

- [x] Tests added/updated for changed logic
- [x] Documentation updated (if public API changed)
- [x] No secrets or credentials in the diff or this description
- [x] Breaking changes noted (if any)
`;
}

// --- verify-risk-level tests ---

test('computeRiskLevel: two-way door with all PASS is LOW', () => {
  const res = computeRiskLevel({
    reversibility: 'two-way',
    gates: allPassGates(),
  });
  assert.equal(res.ok, true);
  assert.equal(res.level, 'LOW');
});

test('computeRiskLevel: minor gaps keep two-way door at MEDIUM', () => {
  for (const override of [
    { 'Runtime verification': 'NOT RUN' },
    { 'Code review (built-in)': 'N/A' },
    { 'Code review (built-in)': 'NOT RUN' },
    { 'Security (built-in)': 'NOT RUN' },
    { 'Security (built-in)': 'N/A' },
  ]) {
    const res = computeRiskLevel({
      reversibility: 'two-way',
      gates: allPassGates(override),
    });
    assert.equal(res.ok, true);
    assert.equal(res.level, 'MEDIUM', `Expected MEDIUM for ${JSON.stringify(override)}`);
  }
});

test('computeRiskLevel: LOW-only findings keep two-way door at MEDIUM', () => {
  const res = computeRiskLevel({
    reversibility: 'two-way',
    gates: allPassGates({ 'Code review': 'ISSUES (LOW)', 'Runtime verification': 'NOT RUN' }),
  });
  assert.equal(res.ok, true);
  assert.equal(res.level, 'MEDIUM');
});

test('computeRiskLevel: Tests NOT RUN -> HIGH (unverified)', () => {
  const res = computeRiskLevel({
    reversibility: 'two-way',
    gates: allPassGates({ Tests: 'NOT RUN' }),
  });
  assert.equal(res.ok, true);
  assert.equal(res.level, 'HIGH (unverified)');
});

test('computeRiskLevel: all dimensions NOT RUN on two-way door -> HIGH (unverified), not CRITICAL', () => {
  const res = computeRiskLevel({
    reversibility: 'two-way',
    gates: allPassGates({
      Tests: 'NOT RUN',
      'Runtime verification': 'NOT RUN',
      'Code review': 'NOT RUN',
      'Code review (built-in)': 'NOT RUN',
      'Security (built-in)': 'NOT RUN',
    }),
  });
  assert.equal(res.ok, true);
  assert.equal(res.level, 'HIGH (unverified)');
});

test('computeRiskLevel: Code review NOT RUN -> HIGH (unverified) even when built-ins PASS', () => {
  const res = computeRiskLevel({
    reversibility: 'two-way',
    gates: allPassGates({ 'Code review': 'NOT RUN', 'Code review (built-in)': 'PASS', 'Security (built-in)': 'PASS' }),
  });
  assert.equal(res.ok, true);
  assert.equal(res.level, 'HIGH (unverified)');
});

test('computeRiskLevel: unresolved MEDIUM or HIGH with no significant gap -> HIGH (findings)', () => {
  const res = computeRiskLevel({
    reversibility: 'two-way',
    gates: allPassGates({
      'Runtime verification': 'NOT RUN',
      'Code review': 'ISSUES (MEDIUM)',
    }),
  });
  assert.equal(res.ok, true);
  assert.equal(res.level, 'HIGH (findings)');
});

test('computeRiskLevel: significant gap + unresolved MEDIUM/HIGH -> HIGH (findings, unverified)', () => {
  const res = computeRiskLevel({
    reversibility: 'two-way',
    gates: allPassGates({
      Tests: 'NOT RUN',
      'Code review': 'ISSUES (MEDIUM)',
    }),
  });
  assert.equal(res.ok, true);
  assert.equal(res.level, 'HIGH (findings, unverified)');
});

test('computeRiskLevel: minor gaps + MEDIUM finding -> HIGH (findings), whereas significant gaps -> HIGH (findings, unverified)', () => {
  const minorGapCases = [
    { 'Runtime verification': 'NOT RUN', 'Code review': 'ISSUES (MEDIUM)' },
    { 'Code review (built-in)': 'N/A', 'Code review': 'ISSUES (MEDIUM)' },
    { 'Security (built-in)': 'N/A', 'Code review': 'ISSUES (MEDIUM)' },
  ];
  for (const overrides of minorGapCases) {
    const res = computeRiskLevel({
      reversibility: 'two-way',
      gates: allPassGates(overrides),
    });
    assert.equal(res.ok, true);
    assert.equal(res.level, 'HIGH (findings)');
  }

  const significantGapCases = [
    { Tests: 'NOT RUN', 'Code review': 'ISSUES (MEDIUM)' },
    { 'Code review': 'NOT RUN', 'Code review (built-in)': 'ISSUES (MEDIUM)' },
  ];
  for (const overrides of significantGapCases) {
    const res = computeRiskLevel({
      reversibility: 'two-way',
      gates: allPassGates(overrides),
    });
    assert.equal(res.ok, true);
    assert.equal(res.level, 'HIGH (findings, unverified)');
  }
});

test('computeRiskLevel: one-way door with clean checks -> HIGH (unverified)', () => {
  const res = computeRiskLevel({
    reversibility: 'one-way',
    gates: allPassGates(),
  });
  assert.equal(res.ok, true);
  assert.equal(res.level, 'HIGH (unverified)');
});

test('computeRiskLevel: one-way door with any gap or finding -> CRITICAL', () => {
  const withGap = computeRiskLevel({
    reversibility: 'one-way',
    gates: allPassGates({ 'Runtime verification': 'NOT RUN' }),
  });
  assert.equal(withGap.level, 'CRITICAL');

  const withLow = computeRiskLevel({
    reversibility: 'one-way',
    gates: allPassGates({ 'Code review': 'ISSUES (LOW)' }),
  });
  assert.equal(withLow.level, 'CRITICAL');
});

test('computeRiskLevel: failing tests, introduced CRITICAL, skipped gates, serious perf -> CRITICAL', () => {
  assert.equal(
    computeRiskLevel({
      reversibility: 'two-way',
      gates: allPassGates({ Tests: 'ISSUES (HIGH)' }),
    }).level,
    'CRITICAL'
  );
  assert.equal(
    computeRiskLevel({
      reversibility: 'two-way',
      gates: allPassGates({ 'Code review': 'ISSUES (CRITICAL)' }),
    }).level,
    'CRITICAL'
  );
  assert.equal(
    computeRiskLevel({
      reversibility: 'two-way',
      gates: allPassGates(),
      skippedGates: true,
    }).level,
    'CRITICAL'
  );
  assert.equal(
    computeRiskLevel({
      reversibility: 'two-way',
      gates: allPassGates(),
      seriousPerfRegression: true,
    }).level,
    'CRITICAL'
  );
});

test('computeRiskLevel: existing CRITICAL security only raises to CRITICAL outside ship mode', () => {
  const inShip = computeRiskLevel({
    reversibility: 'two-way',
    gates: allPassGates(),
    existingCriticalSecurity: true,
  });
  assert.equal(inShip.level, 'LOW');

  const standalone = computeRiskLevel({
    reversibility: 'two-way',
    gates: allPassGates(),
    existingCriticalSecurity: true,
    outsideShipMode: true,
  });
  assert.equal(standalone.level, 'CRITICAL');
});

test('computeRiskLevel: rejects N/A on non-built-in gates', () => {
  const res = computeRiskLevel({
    reversibility: 'two-way',
    gates: allPassGates({ Tests: 'N/A' }),
  });
  assert.equal(res.ok, false);
  assert.match(res.errors[0], /cannot be N\/A/);
});

// --- check-pr-body tests ---

test('checkPrBody: clean LOW PR description passes', () => {
  const body = buildPrBody();
  const res = checkPrBody(body, { repoDir: os.tmpdir() });
  assert.equal(res.ok, true, `Unexpected errors: ${res.errors.join('; ')}`);
  assert.equal(res.computedRiskLevel, 'LOW');
  assert.equal(res.needsHumanReviewLabel, false);
});

test('checkPrBody: catches .env secret leaks without printing the secret value', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-check-env-'));
  try {
    const secretVal = 'super_secret_token_987654321';
    fs.writeFileSync(path.join(tmp, '.env'), `API_TOKEN=${secretVal}\nPORT=3000\n`);
    fs.writeFileSync(path.join(tmp, '.env.example'), 'API_TOKEN=example_not_real_12345\n');

    const bodyWithLeak = buildPrBody({
      output: `\`\`\`console\n{"token": "${secretVal}"}\n\`\`\``,
    });
    const issues = scanForSecrets(bodyWithLeak, tmp);
    assert.equal(issues.length, 1);
    assert.match(issues[0], /API_TOKEN/);
    assert.match(issues[0], /\.env/);
    assert.ok(!issues[0].includes(secretVal), 'Secret value must NEVER appear in output');

    // .env.example value should be skipped
    const bodyWithExample = buildPrBody({
      output: '```console\n{"token": "example_not_real_12345"}\n```',
    });
    assert.deepEqual(scanForSecrets(bodyWithExample, tmp), []);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('checkPrBody: catches common secret patterns and allows redacted placeholders', () => {
  const leakyBody = buildPrBody({
    output: [
      '```console',
      'token=sk-test-4f9a2c71e8b3',
      'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc123',
      'https://admin:hunter2pass@db.internal/app',
      '```',
    ].join('\n'),
  });
  const issues = scanForSecrets(leakyBody, null);
  assert.ok(issues.length >= 3, `Expected >=3 secret issues, got: ${JSON.stringify(issues)}`);
  for (const issue of issues) {
    assert.ok(!issue.includes('sk-test-4f9a2c71e8b3'));
    assert.ok(!issue.includes('hunter2pass'));
    assert.ok(!issue.includes('eyJhbGciOiJIUzI1NiJ9'));
  }

  const safeBody = buildPrBody({
    output: [
      '```console',
      'Authorization: Bearer <redacted>',
      'X-Api-Key: $API_TOKEN',
      'https://user:<redacted>@db.internal/app',
      '```',
    ].join('\n'),
  });
  assert.deepEqual(scanForSecrets(safeBody, null), []);
});

test('checkPrBody: catches .claude/dev/ trace', () => {
  const body = buildPrBody({
    changes: '**New behavior:** Added JSON output (tracked in `.claude/dev/features/2026-12-05-json/`).',
  });
  const res = checkPrBody(body, { repoDir: os.tmpdir() });
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => /\.claude\/dev/.test(e)));
});

test('checkPrBody: catches Risk Level mismatch with table', () => {
  const body = buildPrBody({
    riskLevel: 'MEDIUM',
    gates: allPassGates({ Tests: 'NOT RUN' }),
    needsHumanReview: 'Tests gate was NOT RUN',
  });
  const res = checkPrBody(body, { repoDir: os.tmpdir() });
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => /Risk Level mismatch.*HIGH \(unverified\)/.test(e)));
});

test('checkPrBody: catches Risk table / Unresolved findings mismatch', () => {
  const body = buildPrBody({
    riskLevel: 'HIGH (findings)',
    gates: allPassGates({ 'Code review': 'ISSUES (MEDIUM)' }),
    needsHumanReview: 'Unresolved MEDIUM finding from code-reviewer',
    unresolved: 'None',
  });
  const res = checkPrBody(body, { repoDir: os.tmpdir() });
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => /Risk table \/ Unresolved mismatch/.test(e)));
});

test('checkPrBody: enforces private wording on unresolved security findings', () => {
  const badBody = buildPrBody({
    riskLevel: 'HIGH (findings)',
    gates: allPassGates({ 'Security (built-in)': 'ISSUES (MEDIUM)' }),
    needsHumanReview: 'Unresolved MEDIUM security finding',
    unresolved: '- [MEDIUM] (/security-review) `src/auth.js:42` — SQL injection — not contained: contract — breaks API',
  });
  const badRes = checkPrBody(badBody, { repoDir: os.tmpdir() });
  assert.equal(badRes.ok, false);
  assert.ok(badRes.errors.some((e) => /file:line/.test(e)));
  assert.ok(badRes.errors.some((e) => /neutral wording/.test(e)));

  const goodBody = buildPrBody({
    riskLevel: 'HIGH (findings)',
    gates: allPassGates({ 'Security (built-in)': 'ISSUES (MEDIUM)' }),
    needsHumanReview: 'Unresolved MEDIUM security finding (details shared privately)',
    unresolved: '- [MEDIUM] (/security-review) — security finding, details shared privately',
  });
  const goodRes = checkPrBody(goodBody, { repoDir: os.tmpdir() });
  assert.equal(goodRes.ok, true, `Unexpected errors: ${goodRes.errors.join('; ')}`);
});

test('checkPrBody: rejects bare N/A in Screenshots / Output', () => {
  const body = buildPrBody({ output: 'N/A' });
  const res = checkPrBody(body, { repoDir: os.tmpdir() });
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => /bare "N\/A"/.test(e)));
});

test('checkPrBody: rejects "nothing beyond a normal review" when gaps or one-way door exist', () => {
  const body = buildPrBody({
    riskLevel: 'MEDIUM',
    gates: allPassGates({ 'Runtime verification': 'NOT RUN' }),
    needsHumanReview: 'nothing beyond a normal review',
  });
  const res = checkPrBody(body, { repoDir: os.tmpdir() });
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => /nothing beyond a normal review/.test(e)));
});

test('isHarnessFile identifies instruction files, harness dirs, and lint configs', () => {
  assert.equal(isHarnessFile('AGENTS.md'), true);
  assert.equal(isHarnessFile('packages/api/AGENTS.md'), true);
  assert.equal(isHarnessFile('.agents/rules/testing.md'), true);
  assert.equal(isHarnessFile('.claude/settings.json'), true);
  assert.equal(isHarnessFile('.github/copilot-instructions.md'), true);
  assert.equal(isHarnessFile('eslint.config.mjs'), true);
  assert.equal(isHarnessFile('ruff.toml'), true);
  assert.equal(isHarnessFile('src/index.js'), false);
  // Any case, and other harnesses' instruction files
  assert.equal(isHarnessFile('claude.md'), true);
  assert.equal(isHarnessFile('docs/Agents.MD'), true);
  assert.equal(isHarnessFile('AGENT.md'), true);
  assert.equal(isHarnessFile('CONVENTIONS.md'), true);
  assert.equal(isHarnessFile('.GitHub/Copilot-Instructions.md'), true);
  assert.equal(isHarnessFile('docs/agents-guide.md'), false);
  assert.equal(isHarnessFile('README.md'), false);
});

test('checkPrBody CLI: verifies changed harness files via --base and returns exit code 0/1', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-check-git-'));
  try {
    const git = (args) => execFileSync('git', args, { cwd: tmp, stdio: 'pipe' });
    git(['init', '-b', 'main']);
    git(['config', 'user.email', 'test@example.com']);
    git(['config', 'user.name', 'Test']);
    fs.writeFileSync(path.join(tmp, 'AGENTS.md'), '# Rules\n');
    git(['add', 'AGENTS.md']);
    git(['commit', '-m', 'chore: init']);
    git(['checkout', '-b', 'feat/update-agents']);
    fs.writeFileSync(path.join(tmp, 'AGENTS.md'), '# Rules\n- Run node --test\n');
    git(['add', 'AGENTS.md']);
    git(['commit', '-m', 'docs: add test command']);

    const bodyPath = path.join(tmp, 'pr-body.md');
    fs.writeFileSync(bodyPath, buildPrBody({ needsHumanReview: 'nothing beyond a normal review' }));

    const resMissing = checkPrBody(fs.readFileSync(bodyPath, 'utf8'), {
      repoDir: tmp,
      baseBranch: 'main',
    });
    assert.equal(resMissing.ok, false);
    assert.ok(resMissing.errors.some((e) => /AGENTS\.md/.test(e)));

    fs.writeFileSync(bodyPath, buildPrBody({ needsHumanReview: 'AGENTS.md updated with test command' }));
    const resOk = checkPrBody(fs.readFileSync(bodyPath, 'utf8'), {
      repoDir: tmp,
      baseBranch: 'main',
    });
    assert.equal(resOk.ok, true, `Unexpected errors: ${resOk.errors.join('; ')}`);

    // Also test CLI invocation directly (ship mode needs the code-reviewer report)
    const reviewPath = path.join(tmp, 'review.md');
    fs.writeFileSync(reviewPath, '**Verdict:** PASS\n**Fix loop:** NOT REQUIRED\n\n### Introduced\nNone\n\n### Existing\nNone\n');
    const scriptPath = path.join(__dirname, 'check-pr-body.js');
    const stdout = execFileSync(
      process.execPath,
      [scriptPath, '--body-file', bodyPath, '--repo', tmp, '--base', 'main', '--review-file', reviewPath],
      { encoding: 'utf8' }
    );
    assert.match(stdout, /OK: PR description passed all checks/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('parsePrBodyRisk: handles review-failed single not-reviewed line cleanly', () => {
  const body = buildPrBody({
    riskLevel: 'HIGH (unverified)',
    gates: allPassGates({
      'Code review': 'NOT RUN',
      'Code review (built-in)': 'NOT RUN',
      'Security (built-in)': 'NOT RUN',
    }),
    needsHumanReview: 'independent review failed twice',
    unresolved: '- not reviewed: independent review failed twice',
  });
  const parsed = parsePrBodyRisk(body);
  assert.deepEqual(parsed.errors, []);
  const res = checkPrBody(body, { repoDir: os.tmpdir(), reviewFailed: true });
  assert.equal(res.ok, true, `Unexpected errors: ${res.errors.join('; ')}`);

  // When review failed, reviewing gates cannot read PASS or ISSUES
  const leakyReviewFailed = buildPrBody({
    riskLevel: 'HIGH (unverified)',
    gates: allPassGates({
      'Code review': 'NOT RUN',
      'Code review (built-in)': 'PASS',
      'Security (built-in)': 'NOT RUN',
    }),
    needsHumanReview: 'independent review failed twice',
    unresolved: '- not reviewed: independent review failed twice',
  });
  const resBad = checkPrBody(leakyReviewFailed, { repoDir: os.tmpdir(), reviewFailed: true });
  assert.equal(resBad.ok, false);
  assert.ok(resBad.errors.some((e) => /reviewing gate "Code review \(built-in\)" cannot read "PASS"/.test(e)));
});

test('scanForSecrets: ignores short/common dev .env values, catches symlinked .env, .envrc, and quoted inline comments', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-check-env-edge-'));
  const externalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-check-env-ext-'));
  try {
    fs.writeFileSync(
      path.join(tmp, '.env.test'),
      'JWT_SECRET=test\nDB_PASSWORD=postgres\nAPI_KEY="quoted_real_secret_42" # prod comment\n'
    );
    fs.writeFileSync(
      path.join(tmp, '.envrc'),
      'export SERVICE_TOKEN=envrc_live_secret_999\n'
    );
    const symlinkTarget = path.join(externalDir, 'shared.env');
    fs.writeFileSync(symlinkTarget, 'OAUTH_SECRET=symlinked_secret_abc123\n');
    fs.symlinkSync(symlinkTarget, path.join(tmp, '.env.local'));

    // Normal body containing "test" and "postgres" must NOT false-positive
    const cleanBody = buildPrBody({
      changes: '**New behavior:** Added postgres connection test for status output.',
    });
    assert.deepEqual(scanForSecrets(cleanBody, tmp), []);

    // Quoted value with inline comment must be detected (without quotes)
    const quotedLeak = buildPrBody({
      output: '```console\nkey=quoted_real_secret_42\n```',
    });
    const quotedIssues = scanForSecrets(quotedLeak, tmp);
    assert.equal(quotedIssues.length, 1);
    assert.match(quotedIssues[0], /API_KEY/);
    assert.ok(!quotedIssues[0].includes('quoted_real_secret_42'));

    // .envrc secret must be detected
    const envrcLeak = buildPrBody({
      output: '```console\ntoken=envrc_live_secret_999\n```',
    });
    const envrcIssues = scanForSecrets(envrcLeak, tmp);
    assert.equal(envrcIssues.length, 1);
    assert.match(envrcIssues[0], /SERVICE_TOKEN/);
    assert.match(envrcIssues[0], /\.envrc/);

    // Symlinked .env.local secret must be detected
    const symlinkLeak = buildPrBody({
      output: '```console\nsecret=symlinked_secret_abc123\n```',
    });
    const symlinkIssues = scanForSecrets(symlinkLeak, tmp);
    assert.equal(symlinkIssues.length, 1);
    assert.match(symlinkIssues[0], /OAUTH_SECRET/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(externalDir, { recursive: true, force: true });
  }
});

test('checkPrBody: allows free-form reviewer notes (including bullets) after ### Unresolved findings', () => {
  const afterNone = buildPrBody({
    unresolved: [
      'None',
      '',
      'Reviewer notes:',
      '- Intentionally kept legacy flag for one release.',
      '- Follow-up work tracked in #99.',
    ].join('\n'),
  });
  const resNone = checkPrBody(afterNone, { repoDir: os.tmpdir() });
  assert.equal(resNone.ok, true, `Unexpected errors: ${resNone.errors.join('; ')}`);

  const afterFinding = buildPrBody({
    riskLevel: 'HIGH (findings)',
    gates: allPassGates({ 'Code review': 'ISSUES (MEDIUM)' }),
    needsHumanReview: 'Unresolved MEDIUM finding from code-reviewer',
    unresolved: [
      '- [MEDIUM] (code-reviewer) `src/cli.js:14` — missing retry — not contained: scope — out of scope for #12',
      '',
      'Other notes for reviewers:',
      '- Kept existing exit codes unchanged.',
    ].join('\n'),
  });
  const resFinding = checkPrBody(afterFinding, { repoDir: os.tmpdir() });
  assert.equal(resFinding.ok, true, `Unexpected errors: ${resFinding.errors.join('; ')}`);
});

test('checkPrBody: failing Tests row requires Needs human review', () => {
  const body = buildPrBody({
    riskLevel: 'CRITICAL',
    gates: allPassGates({ Tests: 'ISSUES (HIGH)' }),
    needsHumanReview: 'nothing beyond a normal review',
  });
  const res = checkPrBody(body, { repoDir: os.tmpdir() });
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => /Tests gate is ISSUES \(HIGH\)/.test(e)));
});

test('checkPrBody: fails closed on unknown sources in Unresolved findings', () => {
  const body = buildPrBody({
    riskLevel: 'HIGH (findings)',
    gates: allPassGates({ 'Code review': 'ISSUES (MEDIUM)' }),
    needsHumanReview: 'Unresolved MEDIUM finding',
    unresolved:
      '- [MEDIUM] (code_reviewer) `src/cli.js:14` — bug — not contained: scope — out of scope for #12',
  });
  const res = checkPrBody(body, { repoDir: os.tmpdir() });
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => /unknown source "code_reviewer"/.test(e)));
});

test('checkPrBody: rejects security finding that leaks class or path alongside neutral phrase', () => {
  const leaky = buildPrBody({
    riskLevel: 'HIGH (findings)',
    gates: allPassGates({ 'Security (built-in)': 'ISSUES (HIGH)' }),
    needsHumanReview: 'Unresolved HIGH security finding (details shared privately)',
    unresolved:
      '- [HIGH] (/security-review) SQL injection in auth.py — security finding, details shared privately',
  });
  const res = checkPrBody(leaky, { repoDir: os.tmpdir() });
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => /only the neutral wording/.test(e)));
});

test('scanForSecrets: catches all widened patterns and hybrid .env values without prose false positives', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-check-hybrid-'));
  try {
    fs.writeFileSync(
      path.join(tmp, '.env.test'),
      'JWT_SECRET=test\nDB_PASSWORD=postgres\nADMIN_PASS=hunter2\n'
    );

    // Prose with "test" and "postgres" must pass
    const proseBody = buildPrBody({
      changes: '**New behavior:** Added postgres migration test suite.',
    });
    assert.deepEqual(scanForSecrets(proseBody, tmp), []);

    // Mixed-alnum >=6 char value ("hunter2") caught even bare; short/common values caught in secret contexts
    const contextLeaks = [
      '```console\nJWT_SECRET=test\n```',
      '```console\n{"password": "postgres"}\n```',
      '```console\nredis://:postgres@localhost:6379\n```',
      '```console\noutput: hunter2\n```',
    ];
    for (const out of contextLeaks) {
      const issues = scanForSecrets(buildPrBody({ output: out }), tmp);
      assert.ok(issues.length >= 1, `Expected leak for: ${out}`);
    }

    // All 6 widened secret patterns
    const patternCases = [
      ['sk_test_', 'key=sk_test_4f9a2c71e8b3'],
      ['xoxc-', 'token=xoxc-1234567890-abcdef'],
      ['xoxe-', 'token=xoxe-1234567890-abcdef'],
      ['PGP block', '-----BEGIN PGP PRIVATE KEY BLOCK-----'],
      ['redis empty user', 'redis://:s3cr3tpass@redis.internal:6379'],
      ['JSON auth header', '{"Authorization": "Basic dXNlcjpwYXNz"}'],
      ['lowercase bearer', 'authorization: bearer abcdef1234567890'],
    ];
    for (const [label, sample] of patternCases) {
      const issues = scanForSecrets(buildPrBody({ output: `\`\`\`\n${sample}\n\`\`\`` }), null);
      assert.ok(issues.length >= 1, `Expected secret pattern hit for ${label}: ${sample}`);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('extractNeedsHumanReview & checkPrBody: rejects empty line and reads multi-line paragraph', () => {
  const emptyBody = buildPrBody({ needsHumanReview: '' });
  assert.equal(extractNeedsHumanReview(emptyBody), null);
  const emptyRes = checkPrBody(emptyBody, { repoDir: os.tmpdir() });
  assert.equal(emptyRes.ok, false);
  assert.ok(emptyRes.errors.some((e) => /Missing `\*\*Needs human review:\*\*`/.test(e)));

  const multiLine = buildPrBody({
    needsHumanReview: 'Tests gate was NOT RUN;\npackages/api/AGENTS.md updated with test command.',
    riskLevel: 'HIGH (unverified)',
    gates: allPassGates({ Tests: 'NOT RUN' }),
  });
  const extracted = extractNeedsHumanReview(multiLine);
  assert.match(extracted, /packages\/api\/AGENTS\.md/);
});

test('checkPrBody: handles wrapped Unresolved findings and wrapped not-reviewed lines', () => {
  const wrappedFinding = buildPrBody({
    riskLevel: 'HIGH (findings)',
    gates: allPassGates({ 'Code review': 'ISSUES (MEDIUM)' }),
    needsHumanReview: 'Unresolved MEDIUM finding',
    unresolved: [
      '- [MEDIUM] (code-reviewer) `src/cli.js:14` — missing retry on transient error',
      '  — not contained: scope — out of scope for #12',
    ].join('\n'),
  });
  const resFinding = checkPrBody(wrappedFinding, { repoDir: os.tmpdir() });
  assert.equal(resFinding.ok, true, `Unexpected errors: ${resFinding.errors.join('; ')}`);

  const wrappedNotReviewed = buildPrBody({
    riskLevel: 'HIGH (unverified)',
    gates: allPassGates({
      'Code review': 'NOT RUN',
      'Code review (built-in)': 'NOT RUN',
      'Security (built-in)': 'NOT RUN',
    }),
    needsHumanReview: 'independent review failed twice',
    unresolved: [
      '- not reviewed: independent review failed twice (3 raw findings, in the ship',
      '  report)',
    ].join('\n'),
  });
  const resNotReviewed = checkPrBody(wrappedNotReviewed, {
    repoDir: os.tmpdir(),
    reviewFailed: true,
  });
  assert.equal(resNotReviewed.ok, true, `Unexpected errors: ${resNotReviewed.errors.join('; ')}`);
});

test('isHarnessFile: detects nested agent dirs, .clinerules/, .golangci.toml, tslint.json, rustfmt.toml', () => {
  assert.equal(isHarnessFile('packages/api/.claude/rules/testing.md'), true);
  assert.equal(isHarnessFile('packages/api/.agents/rules/testing.md'), true);
  assert.equal(isHarnessFile('packages/api/.cursor/rules/style.mdc'), true);
  assert.equal(isHarnessFile('.clinerules/project.md'), true);
  assert.equal(isHarnessFile('.golangci.toml'), true);
  assert.equal(isHarnessFile('tslint.json'), true);
  assert.equal(isHarnessFile('rustfmt.toml'), true);
});

test('checkPrBody: requires full nested harness path, detects renamed harness files, fails on bad --base or missing --repo', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-check-nested-'));
  try {
    const git = (args) => execFileSync('git', args, { cwd: tmp, stdio: 'pipe' });
    git(['init', '-b', 'main']);
    git(['config', 'user.email', 'test@example.com']);
    git(['config', 'user.name', 'Test']);
    fs.mkdirSync(path.join(tmp, 'packages/api'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'AGENTS.md'), '# Root\n');
    fs.writeFileSync(path.join(tmp, 'packages/api/AGENTS.md'), '# API\n');
    fs.writeFileSync(path.join(tmp, '.env'), 'LIVE_API_SECRET=root_env_secret_987654\n');
    git(['add', 'AGENTS.md', 'packages/api/AGENTS.md']);
    git(['commit', '-m', 'chore: init']);

    git(['checkout', '-b', 'feat/rename-and-nested']);
    fs.writeFileSync(path.join(tmp, 'packages/api/AGENTS.md'), '# API\n- Updated\n');
    fs.mkdirSync(path.join(tmp, 'docs'), { recursive: true });
    git(['mv', 'AGENTS.md', 'docs/notes.md']);
    git(['add', 'packages/api/AGENTS.md']);
    git(['commit', '-m', 'docs: move root agents and edit nested agents']);

    // Mentioning only root AGENTS.md must NOT satisfy packages/api/AGENTS.md
    const onlyBasename = buildPrBody({
      needsHumanReview: 'AGENTS.md moved to docs/notes.md',
    });
    const resBaseOnly = checkPrBody(onlyBasename, { repoDir: tmp, baseBranch: 'main' });
    assert.equal(resBaseOnly.ok, false);
    assert.ok(
      resBaseOnly.errors.some((e) => e.includes('packages/api/AGENTS.md')),
      `Expected nested path error, got: ${resBaseOnly.errors.join('; ')}`
    );

    // Mentioning both full paths (even wrapped across lines) passes
    const fullPaths = buildPrBody({
      needsHumanReview: 'AGENTS.md renamed to docs/notes.md;\npackages/api/AGENTS.md updated',
    });
    const resBoth = checkPrBody(fullPaths, { repoDir: tmp, baseBranch: 'main' });
    assert.equal(resBoth.ok, true, `Unexpected errors: ${resBoth.errors.join('; ')}`);

    // Bad --base ref must fail closed (error, not warning)
    const badBase = checkPrBody(fullPaths, { repoDir: tmp, baseBranch: 'nonexistent-ref-xyz' });
    assert.equal(badBase.ok, false);
    assert.ok(badBase.errors.some((e) => /Could not diff against base/.test(e)));

    // CLI from subdirectory resolves repo root and finds root .env
    const leakyBodyPath = path.join(tmp, 'leaky.md');
    fs.writeFileSync(
      leakyBodyPath,
      buildPrBody({ output: '```console\nval=root_env_secret_987654\n```' })
    );
    const subRes = checkPrBodyMain([
      '--body-file',
      leakyBodyPath,
      '--repo',
      path.join(tmp, 'packages/api'),
    ]);
    assert.equal(subRes, 1);

    // Nonexistent --repo exits 2
    assert.equal(
      checkPrBodyMain(['--body-file', leakyBodyPath, '--repo', path.join(tmp, 'does-not-exist')]),
      2
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('verify-risk-level main(): CLI entry point handles flags, body-file, and errors', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-risk-cli-'));
  try {
    assert.equal(verifyRiskMain(['--help']), 0);
    assert.equal(verifyRiskMain([]), 2);
    assert.equal(verifyRiskMain(['--unknown-flag']), 2);
    assert.equal(
      verifyRiskMain([
        '--reversibility',
        'two-way',
        '--gate',
        'Tests=PASS',
        '--gate',
        'Runtime verification=PASS',
        '--gate',
        'Code review=PASS',
        '--gate',
        'Code review (built-in)=PASS',
        '--gate',
        'Security (built-in)=PASS',
        '--json',
      ]),
      0
    );

    const bodyPath = path.join(tmp, 'body.md');
    fs.writeFileSync(bodyPath, buildPrBody());
    assert.equal(verifyRiskMain(['--body-file', bodyPath]), 0);

    // Risk level must match the rubric exactly: stating CRITICAL on a LOW PR fails
    const higherPath = path.join(tmp, 'higher.md');
    fs.writeFileSync(higherPath, buildPrBody({ riskLevel: 'CRITICAL' }));
    assert.equal(verifyRiskMain(['--body-file', higherPath]), 1);

    // Stating a level below the rubric (MEDIUM when Tests NOT RUN -> HIGH) fails
    const lowerPath = path.join(tmp, 'lower.md');
    fs.writeFileSync(
      lowerPath,
      buildPrBody({ riskLevel: 'MEDIUM', gates: allPassGates({ Tests: 'NOT RUN' }) })
    );
    assert.equal(verifyRiskMain(['--body-file', lowerPath]), 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('computeRiskLevel: one-way door with all dimensions NOT RUN or N/A is HIGH (unverified), not CRITICAL', () => {
  const allNotRun = {
    Tests: 'NOT RUN',
    'Runtime verification': 'NOT RUN',
    'Code review': 'NOT RUN',
    'Code review (built-in)': 'NOT RUN',
    'Security (built-in)': 'NOT RUN',
  };
  const res = computeRiskLevel({ reversibility: 'one-way', gates: allNotRun });
  assert.equal(res.ok, true);
  assert.equal(res.level, 'HIGH (unverified)');

  // Built-in dimensions N/A + all other dimensions NOT RUN is still no verification evidence -> HIGH (unverified)
  const withNaBuiltins = computeRiskLevel({
    reversibility: 'one-way',
    gates: {
      ...allNotRun,
      'Code review (built-in)': 'N/A',
      'Security (built-in)': 'N/A',
    },
  });
  assert.equal(withNaBuiltins.ok, true);
  assert.equal(withNaBuiltins.level, 'HIGH (unverified)');

  // No evidence plus a listed finding of any severity on a one-way door is CRITICAL
  for (const sev of ['LOW', 'MEDIUM', 'HIGH']) {
    const withFinding = computeRiskLevel({
      reversibility: 'one-way',
      gates: allNotRun,
      unresolvedSeverities: [sev],
    });
    assert.equal(withFinding.ok, true);
    assert.equal(withFinding.level, 'CRITICAL', `one-way, no evidence, ${sev} finding`);
  }

  // Control: the same evidence and findings on a two-way door stay HIGH
  const twoWayLow = computeRiskLevel({
    reversibility: 'two-way',
    gates: allNotRun,
    unresolvedSeverities: ['LOW'],
  });
  assert.equal(twoWayLow.level, 'HIGH (unverified)');
  const twoWayMedium = computeRiskLevel({
    reversibility: 'two-way',
    gates: allNotRun,
    unresolvedSeverities: ['MEDIUM'],
  });
  assert.equal(twoWayMedium.level, 'HIGH (findings, unverified)');

  // Partial verification (some PASS, some NOT RUN) on a one-way door is still CRITICAL
  const partial = computeRiskLevel({
    reversibility: 'one-way',
    gates: { ...allNotRun, Tests: 'PASS' },
  });
  assert.equal(partial.level, 'CRITICAL');

  // Skipped gates on a one-way door is still CRITICAL
  const skipped = computeRiskLevel({
    reversibility: 'one-way',
    gates: allNotRun,
    skippedGates: true,
  });
  assert.equal(skipped.level, 'CRITICAL');
});

test('checkPrBody: requires exact Risk Level match (rejects both higher and dropped qualifiers)', () => {
  // Clean two-way PR (computed LOW) stating HIGH (findings) must fail
  const inflated = buildPrBody({
    riskLevel: 'HIGH (findings)',
  });
  const resInflated = checkPrBody(inflated, { repoDir: os.tmpdir() });
  assert.equal(resInflated.ok, false);
  assert.ok(resInflated.errors.some((e) => /Risk Level mismatch.*rubric computes "LOW"/.test(e)));

  // Floor is HIGH (findings, unverified); stating only HIGH (unverified) drops `findings`
  const droppedQual = buildPrBody({
    riskLevel: 'HIGH (unverified)',
    gates: allPassGates({ Tests: 'NOT RUN', 'Code review': 'ISSUES (MEDIUM)' }),
    needsHumanReview: 'Tests NOT RUN and unresolved MEDIUM finding',
    unresolved:
      '- [MEDIUM] (code-reviewer) `src/a.js:1` — bug — not contained: scope — out of scope for #1',
  });
  const resDropped = checkPrBody(droppedQual, { repoDir: os.tmpdir() });
  assert.equal(resDropped.ok, false);
  assert.ok(resDropped.errors.some((e) => /Risk Level mismatch.*HIGH \(findings, unverified\)/.test(e)));
});

test('scanForSecrets: catches non-word-boundary tokens, skips .env.*.example, allows Bearer prose & redacted Set-Cookie', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-check-patterns-'));
  try {
    fs.writeFileSync(path.join(tmp, '.env.local.example'), 'API_SECRET=example_value_999999\n');

    // .env.local.example must be skipped; Bearer prose and redacted Set-Cookie must pass
    const cleanBody = buildPrBody({
      changes: '**New behavior:** Adds Bearer token support and Bearer auth header parsing.',
      output: [
        '```console',
        'Set-Cookie: session=<redacted>; HttpOnly; Path=/',
        'Cookie: sid=<redacted>',
        'example_value_999999',
        '```',
      ].join('\n'),
    });
    assert.deepEqual(scanForSecrets(cleanBody, tmp), []);

    // Unredacted Set-Cookie must fail
    const badCookie = buildPrBody({
      output: '```console\nSet-Cookie: session=real_session_987654; HttpOnly\n```',
    });
    assert.ok(scanForSecrets(badCookie, null).length >= 1);

    // Non-word-boundary prefixed secrets must be caught
    const boundaryLeaks = [
      '\\nghp_1234567890abcdef',
      'token%3Dghp_1234567890abcdef',
      'MY_TOKEN_ghp_1234567890abcdef',
      'url?k=AKIAIOSFODNN7EXAMPLE',
      'key%3Dsk-1234567890abcdef',
    ];
    for (const sample of boundaryLeaks) {
      const issues = scanForSecrets(buildPrBody({ output: `\`\`\`\n${sample}\n\`\`\`` }), null);
      assert.ok(issues.length >= 1, `Expected pattern match for: ${sample}`);
    }

    // Ordinary words containing "sk-" must NOT false-positive
    const safeWords = buildPrBody({
      changes: '**New behavior:** Added disk-image and task-runner support.',
    });
    assert.deepEqual(scanForSecrets(safeWords, null), []);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('checkPrBody: never echoes raw body text containing secrets in malformed-line error messages', () => {
  const secret = 'TOP_SECRET_LEAK_TOKEN_XYZ987';
  const malformed = buildPrBody({
    reversibility: `custom ${secret}`,
    unresolved: `not-a-bullet ${secret}`,
  });
  const res = checkPrBody(malformed, { repoDir: os.tmpdir() });
  assert.equal(res.ok, false);
  for (const err of res.errors) {
    assert.ok(!err.includes(secret), `Error message leaked raw body text: ${err}`);
  }
});

test('checkPrBody: stops Unresolved findings at blank line, supports --outside-ship-mode, Runtime ISSUES (LOW), and .claude/dev-setup.md', () => {
  // Existing `- [LOW]` finding after a blank line must NOT be parsed as an unresolved finding
  const withExistingAfterBlank = buildPrBody({
    riskLevel: 'HIGH (findings)',
    gates: allPassGates({ 'Code review': 'ISSUES (MEDIUM)' }),
    needsHumanReview: 'Unresolved MEDIUM finding',
    unresolved: [
      '- [MEDIUM] (code-reviewer) `src/a.js:1` — bug — not contained: scope — out of scope for #1',
      '',
      '- [LOW] (code-reviewer) `src/old.js:5` — pre-existing allocation (tracked in #9)',
    ].join('\n'),
  });
  const resExisting = checkPrBody(withExistingAfterBlank, { repoDir: os.tmpdir() });
  assert.equal(resExisting.ok, true, `Unexpected errors: ${resExisting.errors.join('; ')}`);

  // --outside-ship-mode skips ship-mode Risk table <-> Unresolved exact-match and fix-loop reasons
  const standalone = buildPrBody({
    riskLevel: 'HIGH (findings)',
    gates: allPassGates({ 'Code review': 'ISSUES (MEDIUM)' }),
    needsHumanReview: 'Code review reported a MEDIUM finding',
    unresolved: '- [MEDIUM] (code-reviewer) `src/a.js:1` — standalone summary without fix-loop tag',
  });
  assert.equal(checkPrBody(standalone, { repoDir: os.tmpdir(), outsideShipMode: true }).ok, true);
  assert.equal(checkPrBody(standalone, { repoDir: os.tmpdir(), outsideShipMode: false }).ok, false);

  // Runtime verification ISSUES (LOW) does NOT force Needs human review or label, and accepts (verify) source
  const runtimeLow = buildPrBody({
    riskLevel: 'MEDIUM',
    gates: allPassGates({ 'Runtime verification': 'ISSUES (LOW)' }),
    needsHumanReview: 'nothing beyond a normal review',
    unresolved:
      '- [LOW] (verify) `cli.js:12` — minor warning on empty input — cleanup fix not confirmed',
  });
  const resRuntimeLow = checkPrBody(runtimeLow, { repoDir: os.tmpdir() });
  assert.equal(resRuntimeLow.ok, true, `Unexpected errors: ${resRuntimeLow.errors.join('; ')}`);
  assert.equal(resRuntimeLow.needsHumanReviewLabel, false);

  // .claude/dev-setup.md must NOT trigger dev-tasks leak
  const devSetup = buildPrBody({
    needsHumanReview: 'Updated `.claude/dev-setup.md` with setup instructions',
  });
  const resDevSetup = checkPrBody(devSetup, { repoDir: os.tmpdir() });
  assert.equal(resDevSetup.ok, true, `Unexpected errors: ${resDevSetup.errors.join('; ')}`);
  assert.equal(resDevSetup.needsHumanReviewLabel, true);
});

test('checkPrBody: supports --head for release ranges and validates expanded lint configs & required sections', () => {
  assert.equal(isHarnessFile('.swiftlint.yml'), true);
  assert.equal(isHarnessFile('.pre-commit-config.yaml'), true);
  assert.equal(isHarnessFile('.clang-tidy'), true);

  // Missing required section and missing New behavior
  const incomplete = buildPrBody({ changes: '- Changed something without behavior lead.' })
    .replace(/## Testing[\s\S]*?(?=## Screenshots)/, '');
  const resIncomplete = checkPrBody(incomplete, { repoDir: os.tmpdir() });
  assert.equal(resIncomplete.ok, false);
  assert.ok(resIncomplete.errors.some((e) => /Missing required section: `## Testing`/.test(e)));
  assert.ok(resIncomplete.errors.some((e) => /`## Changes` must lead with/.test(e)));

  // --head diffs base...head rather than base...HEAD
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-check-head-'));
  try {
    const git = (args) => execFileSync('git', args, { cwd: tmp, stdio: 'pipe' });
    git(['init', '-b', 'main']);
    git(['config', 'user.email', 'test@example.com']);
    git(['config', 'user.name', 'Test']);
    fs.writeFileSync(path.join(tmp, 'AGENTS.md'), '# root\n');
    fs.writeFileSync(path.join(tmp, 'app.js'), '1;\n');
    git(['add', '.']);
    git(['commit', '-m', 'chore: init']);

    // Release branch `dev` only touches app.js (no harness change)
    git(['checkout', '-b', 'dev']);
    fs.writeFileSync(path.join(tmp, 'app.js'), '2;\n');
    git(['add', 'app.js']);
    git(['commit', '-m', 'feat: update app']);

    // Local HEAD is on an unrelated feature branch that touched AGENTS.md
    git(['checkout', '-b', 'feat/other']);
    fs.writeFileSync(path.join(tmp, 'AGENTS.md'), '# root\n- extra\n');
    git(['add', 'AGENTS.md']);
    git(['commit', '-m', 'docs: update agents']);

    const releaseBody = buildPrBody({ needsHumanReview: 'nothing beyond a normal review' });
    // Diffing main...HEAD demands AGENTS.md, but diffing main...dev does not!
    assert.equal(checkPrBody(releaseBody, { repoDir: tmp, baseBranch: 'main' }).ok, false);
    assert.equal(
      checkPrBody(releaseBody, { repoDir: tmp, baseBranch: 'main', headRef: 'dev' }).ok,
      true
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('checkPrBody: enforces security privacy after blank lines, even under --outside-ship-mode', () => {
  const afterNoneLeak = buildPrBody({
    unresolved: [
      'None',
      '',
      '- [HIGH] (/security-review) `src/auth/login.js:42` — SQL injection in login query',
    ].join('\n'),
  });
  for (const outsideShipMode of [false, true]) {
    const res = checkPrBody(afterNoneLeak, { repoDir: os.tmpdir(), outsideShipMode });
    assert.equal(res.ok, false, `Expected failure for outsideShipMode=${outsideShipMode}`);
    assert.ok(res.errors.some((e) => /neutral wording/.test(e)));
    assert.ok(res.errors.some((e) => /file:line/.test(e)));
  }

  // Neutral security line after blank line does not trigger privacy failure
  const afterNoneNeutral = buildPrBody({
    unresolved: [
      'None',
      '',
      '- [HIGH] (/security-review) — security finding, details shared privately',
    ].join('\n'),
  });
  assert.equal(
    checkPrBody(afterNoneNeutral, { repoDir: os.tmpdir(), outsideShipMode: true }).ok,
    true
  );
});

test('checkPrBody: matches changed harness files as whole path tokens (sub/AGENTS.md does not satisfy AGENTS.md)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-check-token-'));
  try {
    const git = (args) => execFileSync('git', args, { cwd: tmp, stdio: 'pipe' });
    git(['init', '-b', 'main']);
    git(['config', 'user.email', 'test@example.com']);
    git(['config', 'user.name', 'Test']);
    fs.mkdirSync(path.join(tmp, 'sub'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'AGENTS.md'), '# root\n');
    fs.writeFileSync(path.join(tmp, 'sub/AGENTS.md'), '# sub\n');
    git(['add', '.']);
    git(['commit', '-m', 'chore: init']);

    git(['checkout', '-b', 'feat/both-agents']);
    fs.writeFileSync(path.join(tmp, 'AGENTS.md'), '# root v2\n');
    fs.writeFileSync(path.join(tmp, 'sub/AGENTS.md'), '# sub v2\n');
    git(['add', '.']);
    git(['commit', '-m', 'docs: update both agents']);

    // Naming only sub/AGENTS.md must NOT satisfy root AGENTS.md
    const onlySub = buildPrBody({ needsHumanReview: 'Updated sub/AGENTS.md.' });
    const resOnlySub = checkPrBody(onlySub, { repoDir: tmp, baseBranch: 'main' });
    assert.equal(resOnlySub.ok, false);
    assert.ok(resOnlySub.errors.some((e) => /"AGENTS\.md"/.test(e)));

    // Naming both (including with trailing sentence period) passes
    const both = buildPrBody({ needsHumanReview: 'Updated sub/AGENTS.md and AGENTS.md.' });
    const resBoth = checkPrBody(both, { repoDir: tmp, baseBranch: 'main' });
    assert.equal(resBoth.ok, true, `Unexpected errors: ${resBoth.errors.join('; ')}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('scanForSecrets: linear performance on long token-like lines (no regex backtracking hang)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-check-perf-'));
  try {
    fs.writeFileSync(path.join(tmp, '.env.test'), 'JWT_SECRET=test\nDB_PASSWORD=postgres\n');
    const longLine = `${'token_key_secret_'.repeat(2000)}test`;
    const body = buildPrBody({
      output: `\`\`\`console\n${longLine}\n${'a'.repeat(32000)}\n\`\`\``,
    });
    const t0 = Date.now();
    const issues = scanForSecrets(body, tmp);
    const elapsedMs = Date.now() - t0;
    assert.deepEqual(issues, []);
    assert.ok(elapsedMs < 1000, `scanForSecrets took too long: ${elapsedMs}ms`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('checkPrBody: never leaks secrets inside Risk table cells or invalid Risk Level into errors or --json', () => {
  const secret = 'SUPER_SECRET_CELL_998877';
  const badCell = buildPrBody({
    riskLevel: secret,
    gates: allPassGates({
      Tests: `NOT RUN (${secret})`,
      'Code review': `NOT RUN (${secret})`,
    }),
    needsHumanReview: 'nothing beyond a normal review',
    unresolved:
      '- [MEDIUM] (code-reviewer) `src/a.js:1` — bug — not contained: scope — out of scope for #1',
  });
  const res = checkPrBody(badCell, { repoDir: os.tmpdir() });
  assert.equal(res.ok, false);
  assert.equal(res.statedRiskLevel, null);
  for (const err of res.errors) {
    assert.ok(!err.includes(secret), `Error echoed raw cell text: ${err}`);
  }
});

test('scanForSecrets: ignores mid-word secret prefixes and ordinary Bearer / auth / cookie prose', () => {
  const safeProse = buildPrBody({
    changes: [
      '**New behavior:**',
      '- Renamed task_test_helpers.py and disk_live_migration utilities.',
      '- Added weighs_ThresholdValue comparator.',
      '- Fixes authorization: users are redirected when unauthenticated.',
      '- The session cookie: now expires after 24 hours.',
      '- Set-Cookie: header now sets HttpOnly by default.',
      '- Bearer JWTs are now validated on all protected routes.',
    ].join('\n'),
  });
  assert.deepEqual(scanForSecrets(safeProse, null), []);
});

test('checkPrBody: accepts gate-level sources (tests, verify, runtime-verification) and maps them to their rows', () => {
  const withTestsSource = buildPrBody({
    riskLevel: 'CRITICAL',
    gates: allPassGates({ Tests: 'ISSUES (HIGH)' }),
    needsHumanReview: 'Failing test in test/export.test.js (author chose to proceed)',
    unresolved:
      '- [HIGH] (tests) `test/export.test.js:12` — CSV header mismatch — author chose to proceed',
  });
  const resTests = checkPrBody(withTestsSource, { repoDir: os.tmpdir() });
  assert.equal(resTests.ok, true, `Unexpected errors: ${resTests.errors.join('; ')}`);

  // Mismatch: (tests) entry when Tests row reads PASS must fail
  const mismatchedTests = buildPrBody({
    riskLevel: 'CRITICAL',
    gates: allPassGates({ Tests: 'PASS' }),
    needsHumanReview: 'Failing test',
    unresolved:
      '- [HIGH] (tests) `test/export.test.js:12` — CSV header mismatch — author chose to proceed',
  });
  const resMismatch = checkPrBody(mismatchedTests, { repoDir: os.tmpdir() });
  assert.equal(resMismatch.ok, false);
  assert.ok(resMismatch.errors.some((e) => /Risk table \/ Unresolved mismatch.*"Tests"/.test(e)));

  // Pre-existing test failure on base writes Tests ISSUES (HIGH) with Unresolved findings: None
  // (the base failure is noted on Needs human review, not in Unresolved findings)
  const baseTestFailure = buildPrBody({
    riskLevel: 'CRITICAL',
    gates: allPassGates({ Tests: 'ISSUES (HIGH)' }),
    needsHumanReview: 'Pre-existing test failure on base branch (test/export.test.js)',
    unresolved: 'None',
  });
  const resBaseFailure = checkPrBody(baseTestFailure, { repoDir: os.tmpdir() });
  assert.equal(resBaseFailure.ok, true, `Unexpected errors: ${resBaseFailure.errors.join('; ')}`);
});

test('computeRiskLevel: inapplicable N/A — docs-only diff is not a gap, while missing-tool N/A still is', () => {
  const docsOnlyWithTests = {
    Tests: 'PASS',
    'Runtime verification': 'N/A — docs-only diff',
    'Code review': 'PASS',
    'Code review (built-in)': 'N/A — docs-only diff',
    'Security (built-in)': 'N/A — docs-only diff',
  };
  assert.equal(
    computeRiskLevel({ reversibility: 'two-way', gates: docsOnlyWithTests }).level,
    'LOW'
  );

  // Tests may also be N/A — docs-only diff when repo defines no test command; variants accepted
  const docsOnlyNoTests = {
    Tests: 'N/A — docs-only diff (no test command)',
    'Runtime verification': 'N/A (docs-only diff)',
    'Code review': 'PASS',
    'Code review (built-in)': 'N/A - non-code diff',
    'Security (built-in)': 'n/a – Docs-Only Diff',
  };
  assert.equal(
    computeRiskLevel({ reversibility: 'two-way', gates: docsOnlyNoTests }).level,
    'LOW'
  );

  // Missing-tool N/A on a built-in gate is still a minor verification gap -> MEDIUM
  assert.equal(
    computeRiskLevel({
      reversibility: 'two-way',
      gates: { ...docsOnlyWithTests, 'Security (built-in)': 'N/A (unavailable)' },
    }).level,
    'MEDIUM'
  );

  // Code review NOT RUN -> significant gap -> HIGH (unverified)
  assert.equal(
    computeRiskLevel({
      reversibility: 'two-way',
      gates: { ...docsOnlyWithTests, 'Code review': 'NOT RUN' },
    }).level,
    'HIGH (unverified)'
  );

  // Runtime verification NOT RUN on a docs-only diff -> minor gap -> MEDIUM
  assert.equal(
    computeRiskLevel({
      reversibility: 'two-way',
      gates: { ...docsOnlyWithTests, 'Runtime verification': 'NOT RUN' },
    }).level,
    'MEDIUM'
  );

  // Tests NOT RUN -> significant gap -> HIGH (unverified)
  assert.equal(
    computeRiskLevel({
      reversibility: 'two-way',
      gates: { ...docsOnlyWithTests, Tests: 'NOT RUN' },
    }).level,
    'HIGH (unverified)'
  );

  // "(no test command)" is Tests-only: any other gate rejects it
  for (const dim of ['Runtime verification', 'Code review (built-in)', 'Security (built-in)']) {
    const badSuffix = computeRiskLevel({
      reversibility: 'two-way',
      gates: { ...docsOnlyWithTests, [dim]: 'N/A — docs-only diff (no test command)' },
    });
    assert.equal(badSuffix.ok, false, `Accepted (no test command) on ${dim}`);
    assert.ok(badSuffix.errors.some((e) => e.includes(`"${dim}" cannot use "(no test command)"`)));
  }

  // N/A — docs-only diff is rejected on Code review
  const badCodeReview = computeRiskLevel({
    reversibility: 'two-way',
    gates: { ...docsOnlyWithTests, 'Code review': 'N/A — docs-only diff' },
  });
  assert.equal(badCodeReview.ok, false);
  assert.match(badCodeReview.errors[0], /Code review.*cannot be N\/A/);

  // Bare N/A on Code review is still rejected
  const bareCr = computeRiskLevel({
    reversibility: 'two-way',
    gates: allPassGates({ 'Code review': 'N/A' }),
  });
  assert.equal(bareCr.ok, false);
  assert.match(bareCr.errors[0], /Code review.*cannot be N\/A/);

  // One-way door with inapplicable N/A and clean applicable gates -> HIGH (unverified)
  assert.equal(
    computeRiskLevel({ reversibility: 'one-way', gates: docsOnlyWithTests }).level,
    'HIGH (unverified)'
  );
  // One-way door with all applicable gates NOT RUN -> HIGH (unverified), not CRITICAL
  assert.equal(
    computeRiskLevel({
      reversibility: 'one-way',
      gates: { ...docsOnlyWithTests, Tests: 'NOT RUN', 'Code review': 'NOT RUN' },
    }).level,
    'HIGH (unverified)'
  );
  // One-way door with partial verification -> CRITICAL
  assert.equal(
    computeRiskLevel({
      reversibility: 'one-way',
      gates: { ...docsOnlyWithTests, 'Runtime verification': 'NOT RUN' },
    }).level,
    'CRITICAL'
  );
});

test('checkPrBody: allows clean LOW docs-only PR without human review, and rejects docs-only N/A on non-docs diffs via --base', () => {
  const docsOnlyGates = {
    Tests: 'PASS',
    'Runtime verification': 'N/A — docs-only diff',
    'Code review': 'PASS',
    'Code review (built-in)': 'N/A — docs-only diff',
    'Security (built-in)': 'N/A — docs-only diff',
  };
  const docsPrBody = buildPrBody({
    riskLevel: 'LOW',
    gates: docsOnlyGates,
    changes: 'No behavior change.\n\n### Documentation\n- Updated setup instructions.',
    output: 'N/A — docs-only change, nothing to run',
    needsHumanReview: 'nothing beyond a normal review',
  });

  // Without --base: the rubric still computes LOW, but nothing verified the
  // diff is docs-only, so every inapplicable N/A row is an error
  const resNoBase = checkPrBody(docsPrBody, { repoDir: os.tmpdir() });
  assert.equal(resNoBase.ok, false);
  assert.equal(resNoBase.computedRiskLevel, 'LOW');
  assert.equal(resNoBase.needsHumanReviewLabel, false);
  assert.ok(
    resNoBase.errors.some((e) => /Gate "Security \(built-in\)" uses inapplicable N\/A.*pass --base/.test(e))
  );

  // Missing-tool N/A still requires Needs human review
  const missingToolBody = buildPrBody({
    riskLevel: 'MEDIUM',
    gates: allPassGates({ 'Security (built-in)': 'N/A (unavailable)' }),
    needsHumanReview: 'nothing beyond a normal review',
  });
  const resMissingTool = checkPrBody(missingToolBody, { repoDir: os.tmpdir() });
  assert.equal(resMissingTool.ok, false);
  assert.ok(resMissingTool.errors.some((e) => /gate "Security \(built-in\)" is N\/A/.test(e)));

  // With --base on a real git repo
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-check-docs-scope-'));
  try {
    const git = (args) => execFileSync('git', args, { cwd: tmp, stdio: 'pipe' });
    git(['init', '-b', 'main']);
    git(['config', 'user.email', 'test@example.com']);
    git(['config', 'user.name', 'Test']);
    fs.mkdirSync(path.join(tmp, 'docs'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'skills/demo'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'README.md'), '# Repo\n');
    fs.writeFileSync(path.join(tmp, 'docs/guide.md'), '# Guide\n');
    fs.writeFileSync(path.join(tmp, 'app.js'), 'module.exports = 1;\n');
    fs.writeFileSync(path.join(tmp, 'AGENTS.md'), '# Rules\n');
    fs.writeFileSync(path.join(tmp, 'skills/demo/SKILL.md'), '# Skill\n');
    git(['add', '.']);
    git(['commit', '-m', 'chore: init']);

    // 1. Pure docs-only branch -> passes with --base main
    git(['checkout', '-b', 'docs/update']);
    fs.writeFileSync(path.join(tmp, 'README.md'), '# Repo\nUpdated\n');
    fs.writeFileSync(path.join(tmp, 'docs/guide.md'), '# Guide\nUpdated\n');
    git(['add', 'README.md', 'docs/guide.md']);
    git(['commit', '-m', 'docs: update guide']);
    const resDocs = checkPrBody(docsPrBody, { repoDir: tmp, baseBranch: 'main' });
    assert.equal(resDocs.ok, true, `Unexpected errors: ${resDocs.errors.join('; ')}`);

    // --head names the branch to check when HEAD is elsewhere
    git(['checkout', 'main']);
    const resHead = checkPrBody(docsPrBody, {
      repoDir: tmp,
      baseBranch: 'main',
      headRef: 'docs/update',
    });
    assert.equal(resHead.ok, true, `Unexpected errors: ${resHead.errors.join('; ')}`);

    // An empty diff (HEAD is the base) is not docs-only
    const resEmpty = checkPrBody(docsPrBody, { repoDir: tmp, baseBranch: 'main' });
    assert.equal(resEmpty.ok, false);
    assert.ok(resEmpty.errors.some((e) => /not a docs-only diff/.test(e)));

    // 2. Code branch -> rejects N/A — docs-only diff rows
    git(['checkout', 'main']);
    git(['checkout', '-b', 'feat/code']);
    fs.writeFileSync(path.join(tmp, 'app.js'), 'module.exports = 2;\n');
    git(['add', 'app.js']);
    git(['commit', '-m', 'feat: update app']);
    const resCode = checkPrBody(docsPrBody, { repoDir: tmp, baseBranch: 'main' });
    assert.equal(resCode.ok, false);
    assert.ok(
      resCode.errors.some((e) => /Gate "Security \(built-in\)" cannot use inapplicable N\/A.*not a docs-only diff/.test(e))
    );

    // 3. Harness markdown branch -> rejects N/A — docs-only diff rows
    git(['checkout', 'main']);
    git(['checkout', '-b', 'docs/agents']);
    fs.writeFileSync(path.join(tmp, 'AGENTS.md'), '# Rules\n- Added\n');
    git(['add', 'AGENTS.md']);
    git(['commit', '-m', 'docs: update agents']);
    const resHarness = checkPrBody(
      buildPrBody({
        riskLevel: 'LOW',
        gates: docsOnlyGates,
        changes: 'No behavior change.',
        output: 'N/A — docs-only change',
        needsHumanReview: 'AGENTS.md updated',
      }),
      { repoDir: tmp, baseBranch: 'main' }
    );
    assert.equal(resHarness.ok, false);
    assert.ok(resHarness.errors.some((e) => /not a docs-only diff/.test(e)));

    // 4. Skill prompt branch -> rejects N/A — docs-only diff rows
    git(['checkout', 'main']);
    git(['checkout', '-b', 'feat/skill']);
    fs.writeFileSync(path.join(tmp, 'skills/demo/SKILL.md'), '# Skill\nUpdated\n');
    git(['add', 'skills/demo/SKILL.md']);
    git(['commit', '-m', 'feat: update skill']);
    const resSkill = checkPrBody(docsPrBody, { repoDir: tmp, baseBranch: 'main' });
    assert.equal(resSkill.ok, false);
    assert.ok(resSkill.errors.some((e) => /not a docs-only diff/.test(e)));

    // 5. A symlink named *.md -> rejects N/A — docs-only diff rows
    git(['checkout', 'main']);
    git(['checkout', '-b', 'docs/symlink']);
    fs.symlinkSync('../app.js', path.join(tmp, 'docs/app.md'));
    git(['add', 'docs/app.md']);
    git(['commit', '-m', 'docs: link app']);
    const resSymlink = checkPrBody(docsPrBody, { repoDir: tmp, baseBranch: 'main' });
    assert.equal(resSymlink.ok, false);
    assert.ok(resSymlink.errors.some((e) => /not a docs-only diff/.test(e)));

    // 6. A lowercase claude.md is a harness file, not docs
    git(['checkout', 'main']);
    git(['checkout', '-b', 'docs/lowercase-claude']);
    fs.writeFileSync(path.join(tmp, 'docs/claude.md'), '# Rules\n');
    git(['add', 'docs/claude.md']);
    git(['commit', '-m', 'docs: add rules']);
    const resLower = checkPrBody(docsPrBody, { repoDir: tmp, baseBranch: 'main' });
    assert.equal(resLower.ok, false);
    assert.ok(resLower.errors.some((e) => /not a docs-only diff/.test(e)));
    assert.deepEqual(resLower.changedHarnessFiles, ['docs/claude.md']);

    // 7. A .md change in a Docusaurus repo compiles as MDX -> rejects N/A rows
    git(['checkout', 'main']);
    fs.writeFileSync(path.join(tmp, 'docusaurus.config.ts'), 'export default {};\n');
    git(['add', 'docusaurus.config.ts']);
    git(['commit', '-m', 'chore: add docs site']);
    git(['checkout', '-b', 'docs/mdx']);
    fs.writeFileSync(path.join(tmp, 'docs/guide.md'), '# Guide\nMDX\n');
    git(['add', 'docs/guide.md']);
    git(['commit', '-m', 'docs: edit guide']);
    const resMdx = checkPrBody(docsPrBody, { repoDir: tmp, baseBranch: 'main' });
    assert.equal(resMdx.ok, false);
    assert.ok(resMdx.errors.some((e) => /not a docs-only diff/.test(e)));

    // 8. A .md change in a VitePress repo compiles into Vue -> rejects N/A rows
    git(['checkout', 'main']);
    git(['rm', '-q', 'docusaurus.config.ts']);
    fs.mkdirSync(path.join(tmp, 'docs/.vitepress'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'docs/.vitepress/config.mts'), 'export default {};\n');
    git(['add', 'docs/.vitepress/config.mts']);
    git(['commit', '-m', 'chore: move docs site to VitePress']);
    git(['checkout', '-b', 'docs/vitepress']);
    fs.writeFileSync(path.join(tmp, 'docs/guide.md'), '# Guide\n{{ 1 + 1 }}\n');
    git(['add', 'docs/guide.md']);
    git(['commit', '-m', 'docs: edit guide']);
    const resVite = checkPrBody(docsPrBody, { repoDir: tmp, baseBranch: 'main' });
    assert.equal(resVite.ok, false);
    assert.ok(resVite.errors.some((e) => /not a docs-only diff/.test(e)));

    // 9. A prompt saved as .txt is interpreted, not docs -> rejects N/A rows
    git(['checkout', 'main']);
    git(['checkout', '-b', 'docs/prompt-txt']);
    fs.mkdirSync(path.join(tmp, 'src/llm'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'src/llm/system_prompt.txt'), 'You are a helpful agent.\n');
    git(['add', 'src/llm/system_prompt.txt']);
    git(['commit', '-m', 'docs: edit prompt']);
    const resPromptTxt = checkPrBody(docsPrBody, { repoDir: tmp, baseBranch: 'main' });
    assert.equal(resPromptTxt.ok, false);
    assert.ok(resPromptTxt.errors.some((e) => /not a docs-only diff/.test(e)));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// --- --review-file: code-reviewer security findings stay private ---

const PAGESIZE_REVIEW = `## Code Review — 2 files
**Scope:** main...HEAD (merge base: abc1234)
**Verdict:** ISSUES (LOW)
**Fix loop:** NOT REQUIRED

### Introduced
- **[LOW]** [security] (code-reviewer) F1 lib/paginate.js:5 — pageSize has no upper bound. Failure: pageSize=1000000000 builds a page of every item. Fix: cap pageSize at 100. → not contained: contract — a maximum page size is a new API limit
- **[LOW]** (code-reviewer) F2 lib/paginate.js:5 — no cursor-based pagination. Failure: a changing list repeats items. Fix: add a cursor. → not contained: scope — #7 asks only for a page size

### Existing
- **[HIGH]** [security] (code-reviewer) lib/thumbnail.js:12 — shell injection in convert call. Failure: a crafted name runs a command. Fix: use execFile.

### Gaps
None
`;

const CURSOR_BULLET =
  '- [LOW] (code-reviewer) `lib/paginate.js:5` — no cursor-based pagination — not contained: scope — #7 asks only for a page size';

function pageSizeBody(unresolved, needsHumanReview = 'Unresolved LOW findings') {
  return buildPrBody({
    riskLevel: 'MEDIUM',
    gates: allPassGates({ 'Code review': 'ISSUES (LOW)' }),
    needsHumanReview,
    unresolved,
  });
}

test('checkPrBody --review-file: a code-reviewer security finding written without its tag fails', () => {
  const leaky = pageSizeBody(
    [
      '- [LOW] (code-reviewer) `lib/paginate.js:5` — pageSize has no upper bound — not contained: contract — a new API limit',
      CURSOR_BULLET,
    ].join('\n')
  );
  // Without the report the check cannot tell (the regression /code-review found).
  assert.equal(checkPrBody(leaky, { repoDir: os.tmpdir() }).ok, true);

  const res = checkPrBody(leaky, { repoDir: os.tmpdir(), reviewMarkdowns: [PAGESIZE_REVIEW] });
  assert.equal(res.ok, false);
  assert.ok(
    res.errors.some((e) => /1 open introduced LOW security finding\(s\), but Unresolved findings has 0/.test(e)),
    res.errors.join('; ')
  );
});

test('checkPrBody --review-file: private-form bullet passes; a shared non-security location is allowed', () => {
  const body = pageSizeBody(
    ['- [LOW] (code-reviewer) — security finding, details shared privately', CURSOR_BULLET].join('\n')
  );
  const res = checkPrBody(body, { repoDir: os.tmpdir(), reviewMarkdowns: [PAGESIZE_REVIEW] });
  assert.equal(res.ok, true, `Unexpected errors: ${res.errors.join('; ')}`);
});

test('checkPrBody --review-file: an existing security finding location anywhere in the body fails', () => {
  const body = pageSizeBody(
    ['- [LOW] (code-reviewer) — security finding, details shared privately', CURSOR_BULLET].join('\n'),
    'Unresolved LOW findings; existing problem in `lib/thumbnail.js` needs attention'
  );
  const res = checkPrBody(body, { repoDir: os.tmpdir(), reviewMarkdowns: [PAGESIZE_REVIEW] });
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => /names the file of a HIGH security finding/.test(e)), res.errors.join('; '));
  assert.ok(!res.errors.some((e) => /thumbnail/.test(e)), 'errors must not repeat the location');

  const withLine = body.replace('## Testing', 'See lib/thumbnail.js:12 for context.\n\n## Testing');
  const res2 = checkPrBody(withLine, { repoDir: os.tmpdir(), reviewMarkdowns: [PAGESIZE_REVIEW] });
  assert.ok(res2.errors.some((e) => /names the file:line of a HIGH security finding/.test(e)), res2.errors.join('; '));
});

test('checkPrBody --review-file: a security finding listed under Resolved in a later report needs no bullet', () => {
  const reReview = `## Code Review — 2 files
**Verdict:** ISSUES (LOW)
**Fix loop:** NOT REQUIRED

### Introduced
- **[LOW]** (code-reviewer) F2 lib/paginate.js:5 — no cursor-based pagination. Failure: x. Fix: y. → not contained: scope — #7 asks only for a page size

### Existing
None

### Resolved (re-review only)
- **[LOW]** [security] (code-reviewer) F1 lib/paginate.js:5 — fixed in 1234abc
`;
  const body = pageSizeBody(CURSOR_BULLET);
  const res = checkPrBody(body, {
    repoDir: os.tmpdir(),
    reviewMarkdowns: [PAGESIZE_REVIEW.replace(/### Existing[\s\S]*?### Gaps/, '### Existing\nNone\n\n### Gaps'), reReview],
  });
  assert.equal(res.ok, true, `Unexpected errors: ${res.errors.join('; ')}`);
});

const DB_REVIEW = `## Code Review — 1 file
**Verdict:** ISSUES (HIGH)
**Fix loop:** REQUIRED (2 HIGH)

### Introduced
- **[HIGH]** [security] (code-reviewer) F1 lib/db.js:10 — SQL built from input. Failure: x. Fix: y. → must fix
- **[HIGH]** [security] (code-reviewer) F2 lib/db.js:30 — missing auth check. Failure: x. Fix: y. → must fix

### Existing
None
`;

function dbReReview(introduced, resolved) {
  return `## Code Review — 1 file
**Verdict:** ${introduced ? 'ISSUES (HIGH)' : 'PASS'}
**Fix loop:** ${introduced ? 'REQUIRED (1 HIGH)' : 'NOT REQUIRED'}

### Introduced
${introduced || 'None'}

### Existing
None

### Resolved (re-review only)
${resolved}
`;
}

function dbBody(unresolved) {
  return buildPrBody({
    riskLevel: 'HIGH (findings)',
    gates: allPassGates({ 'Code review': unresolved === 'None' ? 'PASS' : 'ISSUES (HIGH)' }),
    needsHumanReview: unresolved === 'None' ? 'nothing beyond a normal review' : 'Unresolved HIGH findings',
    unresolved,
  });
}

test('checkPrBody --review-file: a fix that shifts lines still resolves the security finding', () => {
  const reReview = dbReReview(
    '',
    [
      '- **[HIGH]** [security] (code-reviewer) F1 lib/db.js:12 — fixed in 1234abc',
      '- **[HIGH]** [security] (code-reviewer) F2 lib/db.js:33 — fixed in 1234abc',
    ].join('\n')
  );
  const res = checkPrBody(dbBody('None'), { repoDir: os.tmpdir(), reviewMarkdowns: [DB_REVIEW, reReview] });
  assert.ok(!res.errors.some((e) => /open introduced/.test(e)), res.errors.join('; '));
});

test('checkPrBody --review-file: a still-open security finding at a shifted line counts once', () => {
  const reReview = dbReReview(
    '- **[HIGH]** [security] (code-reviewer) F2 lib/db.js:31 — missing auth check. Failure: x. Fix: y. → must fix',
    '- **[HIGH]** [security] (code-reviewer) F1 lib/db.js:12 — fixed in 1234abc'
  );
  const one = dbBody('- [HIGH] (code-reviewer) — security finding, details shared privately');
  const res = checkPrBody(one, { repoDir: os.tmpdir(), reviewMarkdowns: [DB_REVIEW, reReview] });
  assert.ok(!res.errors.some((e) => /open introduced/.test(e)), res.errors.join('; '));

  const none = checkPrBody(dbBody('None'), { repoDir: os.tmpdir(), reviewMarkdowns: [DB_REVIEW, reReview] });
  assert.ok(
    none.errors.some((e) => /1 open introduced HIGH security finding\(s\), but Unresolved findings has 0/.test(e)),
    none.errors.join('; ')
  );
});

test('checkPrBody --review-file: a new security finding in the fixed file stays open', () => {
  const first = DB_REVIEW.replace(/^- \*\*\[HIGH\]\*\* \[security\] \(code-reviewer\) F2 lib\/db\.js:30 .*\n/m, '');
  const reReview = dbReReview(
    '- **[HIGH]** [security] (code-reviewer) F2 lib/db.js:40 — the fix logs the raw query with its parameters. Failure: x. Fix: y. → must fix',
    '- **[HIGH]** [security] (code-reviewer) F1 lib/db.js:12 — fixed in 1234abc'
  );
  const res = checkPrBody(dbBody('None'), { repoDir: os.tmpdir(), reviewMarkdowns: [first, reReview] });
  assert.ok(
    res.errors.some((e) => /1 open introduced HIGH security finding\(s\), but Unresolved findings has 0/.test(e)),
    res.errors.join('; ')
  );
});

test('checkPrBody --review-file: a fixed non-security finding does not close a security one in the same file', () => {
  const first = DB_REVIEW.replace(
    /^- \*\*\[HIGH\]\*\* \[security\] \(code-reviewer\) F2 lib\/db\.js:30 .*$/m,
    '- **[HIGH]** (code-reviewer) F2 lib/db.js:50 — total ignores refunds. Failure: x. Fix: y. → must fix'
  );
  const reReview = dbReReview(
    '- **[HIGH]** [security] (code-reviewer) F1 lib/db.js:10 — SQL built from input. Failure: x. Fix: y. → must fix',
    '- **[HIGH]** (code-reviewer) F2 lib/db.js:52 — fixed in 1234abc'
  );
  const res = checkPrBody(dbBody('None'), { repoDir: os.tmpdir(), reviewMarkdowns: [first, reReview] });
  assert.ok(
    res.errors.some((e) => /1 open introduced HIGH security finding\(s\), but Unresolved findings has 0/.test(e)),
    res.errors.join('; ')
  );
});

test('checkPrBody --review-file: an open non-security introduced finding must be on Unresolved findings', () => {
  const report = `## Code Review — 1 file
**Verdict:** ISSUES (HIGH)
**Fix loop:** REQUIRED (1 HIGH)

### Introduced
- **[HIGH]** (code-reviewer) F1 lib/total.js:8 — total ignores refunds. Failure: a refunded order is counted twice. Fix: subtract refunds. → must fix

### Existing
None
`;
  // All PASS, "None" unresolved, LOW risk: the body hides the open HIGH.
  const hidden = checkPrBody(buildPrBody(), { repoDir: os.tmpdir(), reviewMarkdowns: [report] });
  assert.equal(hidden.ok, false);
  assert.ok(
    hidden.errors.some((e) => /1 open introduced HIGH finding\(s\) that are not security findings, but Unresolved findings lists 0/.test(e)),
    hidden.errors.join('; ')
  );

  const listed = buildPrBody({
    riskLevel: 'HIGH (findings)',
    gates: allPassGates({ 'Code review': 'ISSUES (HIGH)' }),
    needsHumanReview: 'Unresolved HIGH finding',
    unresolved: '- [HIGH] (code-reviewer) `lib/total.js:8` — total ignores refunds — stopped after 2 fix rounds',
  });
  const ok = checkPrBody(listed, { repoDir: os.tmpdir(), reviewMarkdowns: [report] });
  assert.equal(ok.ok, true, ok.errors.join('; '));

  // A re-review that resolves it closes it; one that re-tags it existing does
  // not: the first grade stands until the finding is fixed.
  const reReview = (section) => `## Code Review — 1 file
**Verdict:** PASS
**Fix loop:** NOT REQUIRED

### Introduced
None

### Existing
${section === 'Existing' ? '- **[HIGH]** (code-reviewer) F1 lib/total.js:8 — total ignores refunds; `git blame` shows it on main. Failure: x. Fix: y.' : 'None'}

### Resolved (re-review only)
${section === 'Resolved' ? '- **[HIGH]** (code-reviewer) F1 lib/total.js:9 — fixed in 1234abc' : 'None'}
`;
  const fixed = checkPrBody(buildPrBody(), { repoDir: os.tmpdir(), reviewMarkdowns: [report, reReview('Resolved')] });
  assert.equal(fixed.ok, true, fixed.errors.join('; '));
  const retagged = checkPrBody(buildPrBody(), { repoDir: os.tmpdir(), reviewMarkdowns: [report, reReview('Existing')] });
  assert.ok(
    retagged.errors.some((e) => /1 open introduced HIGH finding\(s\) that are not security findings, but Unresolved findings lists 0/.test(e)),
    retagged.errors.join('; ')
  );
  const stillListed = checkPrBody(listed, { repoDir: os.tmpdir(), reviewMarkdowns: [report, reReview('Existing')] });
  assert.equal(stillListed.ok, true, stillListed.errors.join('; '));
});

test('checkPrBody --review-file: the first grade holds across reports; a raise counts once; a dispute goes on Needs human review', () => {
  const report = (sev, extra = '') => `## Code Review — 1 file
**Verdict:** ISSUES (${sev})
**Fix loop:** REQUIRED

### Introduced
- **[${sev}]** (code-reviewer) F1 lib/total.js:8 — total ignores refunds. Failure: x. Fix: y. ${extra}→ must fix

### Existing
None
`;
  const body = (sev, nhr = `Unresolved ${sev} finding`) =>
    buildPrBody({
      riskLevel: 'HIGH (findings)',
      gates: allPassGates({ 'Code review': `ISSUES (${sev})` }),
      needsHumanReview: nhr,
      unresolved: `- [${sev}] (code-reviewer) \`lib/total.js:8\` — total ignores refunds — stopped after 2 fix rounds`,
    });
  const opts = (reviews) => ({ repoDir: os.tmpdir(), reviewMarkdowns: reviews });

  // Raised MEDIUM -> HIGH: one open HIGH, no MEDIUM left over.
  const raised = checkPrBody(body('HIGH'), opts([report('MEDIUM'), report('HIGH')]));
  assert.equal(raised.ok, true, raised.errors.join('; '));

  // Lowered HIGH -> MEDIUM: still one open HIGH, at the first grade.
  const lowered = checkPrBody(body('MEDIUM'), opts([report('HIGH'), report('MEDIUM')]));
  assert.ok(
    lowered.errors.some((e) => /1 open introduced HIGH finding\(s\) that are not security findings, but Unresolved findings lists 0/.test(e)),
    lowered.errors.join('; ')
  );
  assert.equal(checkPrBody(body('HIGH'), opts([report('HIGH'), report('MEDIUM')])).ok, true);

  // A disputed open finding must be named on Needs human review.
  const disputed = [report('HIGH'), report('HIGH', 'Disputed: the author says main has this line; git blame shows this branch. ')];
  const silent = checkPrBody(body('HIGH'), opts(disputed));
  assert.ok(silent.errors.some((e) => /disputes the grade of an open introduced finding/.test(e)), silent.errors.join('; '));
  const named = checkPrBody(body('HIGH', 'Unresolved HIGH finding, its introduced tag disputed by the reviewer'), opts(disputed));
  assert.equal(named.ok, true, named.errors.join('; '));
});

test('checkPrBody --reverted: a reverted cleanup commit leaves the count, and its LOW comes back', () => {
  const first = `## Code Review — 1 file
**Verdict:** ISSUES (LOW)
**Fix loop:** NOT REQUIRED

### Introduced
- **[LOW]** [security] (code-reviewer) F1 lib/db.js:10 — error message echoes the query. Failure: x. Fix: y. → contained
- **[LOW]** (code-reviewer) F2 lib/db.js:20 — magic number. Failure: x. Fix: y. → contained

### Existing
None
`;
  // The closing review confirms both cleanup fixes, but one cleanup commit
  // (abc1234) also added a HIGH, so ship mode reverted it.
  const closing = `## Code Review — 1 file
**Verdict:** ISSUES (HIGH)
**Fix loop:** REQUIRED (1 HIGH)

### Introduced
- **[HIGH]** [security] (code-reviewer) F3 lib/db.js:12 — cleanup commit abc1234 logs the raw query with its parameters. Failure: x. Fix: revert abc1234. → must fix

### Existing
None

### Resolved (re-review only)
- **[LOW]** [security] (code-reviewer) F1 lib/db.js:10 — fixed in abc1234
- **[LOW]** (code-reviewer) F2 lib/db.js:20 — fixed in def5678
`;
  const body = (unresolved) =>
    buildPrBody({
      riskLevel: 'MEDIUM',
      gates: allPassGates({ 'Code review': 'ISSUES (LOW)' }),
      needsHumanReview: 'Unresolved LOW finding',
      unresolved,
    });
  const reopened = body('- [LOW] (code-reviewer) — security finding, details shared privately');
  const reviews = { repoDir: os.tmpdir(), reviewMarkdowns: [first, closing] };

  // Without --reverted: the HIGH the revert removed still demands a bullet,
  // and the LOW the revert reopened is counted as fixed.
  const stuck = checkPrBody(reopened, reviews);
  assert.ok(stuck.errors.some((e) => /1 open introduced HIGH security finding/.test(e)), stuck.errors.join('; '));

  const ok = checkPrBody(reopened, { ...reviews, revertedCommits: ['abc1234'] });
  assert.equal(ok.ok, true, ok.errors.join('; '));

  const hidden = checkPrBody(body('None').replace('ISSUES (LOW)', 'PASS'), { ...reviews, revertedCommits: ['abc1234def'] });
  assert.ok(
    hidden.errors.some((e) => /1 open introduced LOW security finding\(s\), but Unresolved findings has 0/.test(e)),
    hidden.errors.join('; ')
  );

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reverted-'));
  const log = console.log;
  const err = console.error;
  console.log = () => {};
  console.error = () => {};
  try {
    fs.writeFileSync(path.join(dir, 'body.md'), reopened);
    fs.writeFileSync(path.join(dir, 'first.md'), first);
    fs.writeFileSync(path.join(dir, 'closing.md'), closing);
    const args = ['--body-file', path.join(dir, 'body.md'), '--repo', dir, '--review-file', path.join(dir, 'first.md'), '--review-file', path.join(dir, 'closing.md')];
    assert.equal(checkPrBodyMain(args), 1);
    assert.equal(checkPrBodyMain([...args, '--reverted', 'abc1234']), 0);
    assert.equal(checkPrBodyMain([...args, '--reverted', 'not-a-sha']), 2);
  } finally {
    console.log = log;
    console.error = err;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkPrBody --review-file: a full path inside the repo is matched as its repo-relative location', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'prbody-abs-'));
  const inside = DB_REVIEW.replace(/lib\/db\.js:/g, `${repo}/lib/db.js:`);
  const two = dbBody(
    ['- [HIGH] (code-reviewer) — security finding, details shared privately', '- [HIGH] (code-reviewer) — security finding, details shared privately'].join('\n')
  );
  const clean = checkPrBody(two, { repoDir: repo, reviewMarkdowns: [inside] });
  assert.ok(!clean.errors.some((e) => /security finding from the code-reviewer report|open introduced/.test(e)), clean.errors.join('; '));
  // Named at the end of a sentence.
  const leaky = two.replace('## Testing', 'The query is built at lib/db.js:10.\n\n## Testing');
  const res = checkPrBody(leaky, { repoDir: repo, reviewMarkdowns: [inside] });
  assert.ok(res.errors.some((e) => /names the file:line of a HIGH security finding/.test(e)), res.errors.join('; '));
  const f = parseReviewFindings(inside, repo);
  assert.deepEqual(f.map((x) => x.location), ['lib/db.js:10', 'lib/db.js:30']);
  // A repo-relative Resolved entry closes the full-path Introduced one.
  const reReview = dbReReview(
    '',
    ['- **[HIGH]** [security] (code-reviewer) F1 lib/db.js:12 — fixed in 1234abc', '- **[HIGH]** [security] (code-reviewer) F2 lib/db.js:33 — fixed in 1234abc'].join('\n')
  );
  const resolved = checkPrBody(dbBody('None'), { repoDir: repo, reviewMarkdowns: [inside, reReview] });
  assert.ok(!resolved.errors.some((e) => /open introduced/.test(e)), resolved.errors.join('; '));
});

test('checkPrBody --review-file: a full path outside the checkout is matched as its longest in-repo tail', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'prbody-outside-'));
  for (const f of ['lib/db.js', 'docs/README.md', 'README.md']) {
    fs.mkdirSync(path.join(repo, path.dirname(f)), { recursive: true });
    fs.writeFileSync(path.join(repo, f), 'x\n');
  }
  const outside = DB_REVIEW.replace(/lib\/db\.js:/g, '/mnt/other/checkout/lib/db.js:');
  assert.deepEqual(parseReviewFindings(outside, repo).map((x) => x.location), ['lib/db.js:10', 'lib/db.js:30']);

  // The repo-relative form in the body is caught.
  const two = dbBody(
    ['- [HIGH] (code-reviewer) — security finding, details shared privately', '- [HIGH] (code-reviewer) — security finding, details shared privately'].join('\n')
  );
  const leaky = two.replace('## Testing', 'The query is built at lib/db.js:10.\n\n## Testing');
  const res = checkPrBody(leaky, { repoDir: repo, reviewMarkdowns: [outside] });
  assert.ok(res.errors.some((e) => /names the file:line of a HIGH security finding/.test(e)), res.errors.join('; '));

  // A repo-relative Resolved entry closes it, so no bullet is owed.
  const reReview = dbReReview(
    '',
    ['- **[HIGH]** [security] (code-reviewer) F1 lib/db.js:12 — fixed in 1234abc', '- **[HIGH]** [security] (code-reviewer) F2 lib/db.js:33 — fixed in 1234abc'].join('\n')
  );
  const resolved = checkPrBody(dbBody('None'), { repoDir: repo, reviewMarkdowns: [outside, reReview] });
  assert.ok(!resolved.errors.some((e) => /open introduced/.test(e)), resolved.errors.join('; '));

  // A path with a space, a backticked path, and a same-named file higher up.
  const loc = (text) => parseReviewFindings(`### Introduced\n- **[HIGH]** [security] (code-reviewer) ${text} — x. → must fix\n`, repo)[0].location;
  assert.equal(loc('/home/my repo/lib/db.js:10'), 'lib/db.js:10');
  assert.equal(loc('`/mnt/other/checkout/lib/db.js:10`'), 'lib/db.js:10');
  assert.equal(loc('/mnt/other/checkout/docs/README.md:5'), 'docs/README.md:5');
  // No in-repo tail: kept as written. A tail with `..` is never tried.
  assert.equal(loc('/mnt/other/checkout/lib/gone.js:3'), 'mnt/other/checkout/lib/gone.js:3');
  assert.equal(loc('/mnt/x/../README.md:1'), 'README.md:1');
  // A relative location is never shortened.
  assert.equal(loc('src/docs/README.md:5'), 'src/docs/README.md:5');

  // The same-named non-security file can still be named in the body.
  const sameName = `### Introduced
- **[HIGH]** [security] (code-reviewer) /mnt/other/checkout/docs/README.md:5 — x. → must fix
- **[MEDIUM]** (code-reviewer) README.md:5 — y. → not contained: scope — z

### Existing
None
`;
  const body = buildPrBody({
    riskLevel: 'HIGH (findings)',
    gates: allPassGates({ 'Code review': 'ISSUES (HIGH)' }),
    needsHumanReview: 'Unresolved HIGH and MEDIUM findings',
    unresolved: [
      '- [HIGH] (code-reviewer) — security finding, details shared privately',
      '- [MEDIUM] (code-reviewer) `README.md:5` — y — not contained: scope — z',
    ].join('\n'),
  });
  const ok = checkPrBody(body, { repoDir: repo, reviewMarkdowns: [sameName] });
  assert.ok(!ok.errors.some((e) => /security finding from the code-reviewer report/.test(e)), ok.errors.join('; '));
});

function harnessRepo() {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'prbody-harness-sec-'));
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'test');
  fs.mkdirSync(path.join(repo, '.claude'));
  fs.writeFileSync(path.join(repo, '.claude/settings.json'), '{"permissions":{"allow":["Bash(*)"]}}\n');
  git('add', '.');
  git('commit', '-qm', 'base');
  git('checkout', '-qb', 'feat');
  fs.writeFileSync(path.join(repo, '.claude/settings.json'), '{"permissions":{"allow":["Bash(npm test)"]}}\n');
  git('commit', '-qam', 'tighten');
  return repo;
}

const SETTINGS_REVIEW = `### Introduced
- **[HIGH]** [security] (code-reviewer) F1 .claude/settings.json:4 — allows Bash(*). Failure: x. Fix: y. → must fix

### Existing
None
`;

test('checkPrBody --review-file: Needs human review may name a changed harness file that holds a security finding', () => {
  const repo = harnessRepo();
  const resolved = dbReReview('', '- **[HIGH]** [security] (code-reviewer) F1 .claude/settings.json:4 — fixed in 1234abc');
  const body = (nhr, unresolved = 'None') =>
    buildPrBody({
      riskLevel: 'HIGH (findings)',
      gates: allPassGates({ 'Code review': unresolved === 'None' ? 'PASS' : 'ISSUES (HIGH)' }),
      needsHumanReview: nhr,
      unresolved,
    });
  const opts = (reviews) => ({ repoDir: repo, baseBranch: 'main', reviewMarkdowns: reviews });
  const privacy = /security finding from the code-reviewer report/;

  // Fixed finding: naming the changed harness file passes the privacy check.
  const named = checkPrBody(body('changed harness file .claude/settings.json'), opts([SETTINGS_REVIEW, resolved]));
  assert.ok(!named.errors.some((e) => privacy.test(e) || /must name changed harness file/.test(e)), named.errors.join('; '));

  // Open finding: the same, with its private-form bullet.
  const open = checkPrBody(
    body('changed harness file .claude/settings.json; unresolved HIGH', '- [HIGH] (code-reviewer) — security finding, details shared privately'),
    opts([SETTINGS_REVIEW])
  );
  assert.ok(!open.errors.some((e) => privacy.test(e) || /open introduced/.test(e)), open.errors.join('; '));

  // Its path:LINE in Needs human review, or its file in Unresolved findings, still fails.
  const withLine = checkPrBody(body('changed harness file .claude/settings.json:4'), opts([SETTINGS_REVIEW, resolved]));
  assert.ok(withLine.errors.some((e) => /names the file:line of a HIGH security finding/.test(e)), withLine.errors.join('; '));
  const inUnres = checkPrBody(
    body(
      'changed harness file .claude/settings.json; unresolved HIGH',
      '- [HIGH] (code-reviewer) — security finding, details shared privately\n- [LOW] (code-reviewer) — wording in .claude/settings.json — x'
    ),
    opts([SETTINGS_REVIEW])
  );
  assert.ok(inUnres.errors.some((e) => /names the file of a HIGH security finding/.test(e)), inUnres.errors.join('; '));

  // Without --base the file is not known to be a changed harness file.
  const noBase = checkPrBody(body('changed harness file .claude/settings.json'), {
    repoDir: repo,
    reviewMarkdowns: [SETTINGS_REVIEW, resolved],
  });
  assert.ok(noBase.errors.some((e) => /names the file of a HIGH security finding/.test(e)), noBase.errors.join('; '));
});

test('parseReviewFindings: a misplaced [security] tag still marks a security finding', () => {
  const misplaced = DB_REVIEW.replace('[security] (code-reviewer) F1', '(code-reviewer) F1 [security]');
  assert.deepEqual(parseReviewFindings(misplaced).map((x) => x.isSecurity), [true, true]);
  const afterLocation = DB_REVIEW.replace(/\[security\] \(code-reviewer\) F1 (\S+)/, '(code-reviewer) F1 $1 [security]');
  assert.notEqual(afterLocation, DB_REVIEW);
  const parsed = parseReviewFindings(afterLocation);
  assert.deepEqual(parsed.map((x) => x.isSecurity), [true, true]);
  assert.match(parsed[0].location, /^lib\/db\.js:\d+$/);
});

test('checkPrBody --review-file: a location written with ./ is matched without it', () => {
  const dotted = DB_REVIEW.replace(/lib\/db\.js:/g, './lib/db.js:');
  assert.deepEqual(parseReviewFindings(dotted).map((x) => x.location), ['lib/db.js:10', 'lib/db.js:30']);
  const two = dbBody(
    ['- [HIGH] (code-reviewer) — security finding, details shared privately', '- [HIGH] (code-reviewer) — security finding, details shared privately'].join('\n')
  );
  const leaky = two.replace('## Testing', 'Fixes lib/db.js:10.\n\n## Testing');
  const res = checkPrBody(leaky, { repoDir: os.tmpdir(), reviewMarkdowns: [dotted] });
  assert.ok(res.errors.some((e) => /names the file:line of a HIGH security finding/.test(e)), res.errors.join('; '));
  // The body may write the ./ too, whichever way the report wrote it.
  for (const report of [dotted, DB_REVIEW]) {
    const dotBody = checkPrBody(two.replace('## Testing', 'Fixes ./lib/db.js:10.\n\n## Testing'), { repoDir: os.tmpdir(), reviewMarkdowns: [report] });
    assert.ok(dotBody.errors.some((e) => /names the file:line of a HIGH security finding/.test(e)), dotBody.errors.join('; '));
  }
  // Another file that only ends in the same path is not a match.
  const other = checkPrBody(two.replace('## Testing', 'Fixes ../lib/db.js:10 and vendor/lib/db.js:10.\n\n## Testing'), { repoDir: os.tmpdir(), reviewMarkdowns: [DB_REVIEW] });
  assert.ok(!other.errors.some((e) => /names the file:line/.test(e)), other.errors.join('; '));
});

// Location shapes a finding can name: [as written, path, line].
const SHAPES = [
  ['Dockerfile:12', 'Dockerfile', '12'],
  ['Makefile:3', 'Makefile', '3'],
  ['bin/deploy:4', 'bin/deploy', '4'],
  ['app/[id]/page.tsx:10', 'app/[id]/page.tsx', '10'],
  ['src/routes/+page.server.ts:5', 'src/routes/+page.server.ts', '5'],
  ['.env.example:2', '.env.example', '2'],
  ['packages/@acme/api/src/auth.ts:7', 'packages/@acme/api/src/auth.ts', '7'],
  ['lib/db.js:10', 'lib/db.js', '10'],
  ['lib/db.js', 'lib/db.js', null],
  ['Dockerfile', 'Dockerfile', null],
];

function securityReport(text) {
  return `## Code Review — 1 file
**Verdict:** ISSUES (HIGH)
**Fix loop:** REQUIRED (1 HIGH)

### Introduced
- **[HIGH]** [security] (code-reviewer) ${text} → must fix

### Existing
None
`;
}

const PRIVATE_HIGH = buildPrBody({
  riskLevel: 'HIGH (findings)',
  gates: allPassGates({ 'Code review': 'ISSUES (HIGH)' }),
  needsHumanReview: 'Unresolved HIGH finding',
  unresolved: '- [HIGH] (code-reviewer) — security finding, details shared privately',
});

test('checkPrBody --review-file: the private location is the one right after the sources, whatever its path shape', () => {
  const privacy = /security finding from the code-reviewer report/;
  for (const [loc, file, line] of SHAPES) {
    const report = securityReport(`${loc} — copies config/secrets.yml into the image. Failure: x. Fix: y.`);
    assert.deepEqual(parseReviewFindings(report).map((f) => f.location), [loc], loc);
    const opts = { repoDir: os.tmpdir(), reviewMarkdowns: [report] };
    assert.equal(checkPrBody(PRIVATE_HIGH, opts).ok, true, `${loc}: ${checkPrBody(PRIVATE_HIGH, opts).errors.join('; ')}`);

    // The real location is protected, and a path from the prose is not taken for it.
    const named = checkPrBody(PRIVATE_HIGH.replace('## Testing', `The auth gap at ${loc} is not fixed here.\n\n## Testing`), opts);
    if (line) {
      assert.ok(named.errors.some((e) => /names the file:line of a HIGH security finding/.test(e)), `${loc}: ${named.errors.join('; ')}`);
    }
    const inNhr = checkPrBody(PRIVATE_HIGH.replace('Unresolved HIGH finding', `Unresolved HIGH finding in ${file}`), opts);
    assert.ok(inNhr.errors.some((e) => /Needs human review or Unresolved findings names the file of a HIGH security finding/.test(e)), `${loc}: ${inNhr.errors.join('; ')}`);
    const prose = checkPrBody(PRIVATE_HIGH.replace('## Testing', 'It copies config/secrets.yml:1 into the image.\n\n## Testing'), opts);
    assert.ok(!prose.errors.some((e) => privacy.test(e)), `${loc}: ${prose.errors.join('; ')}`);
  }
});

test('checkPrBody --review-file: an open security finding counts with any path shape, or with no location', () => {
  for (const text of [...SHAPES.map(([loc]) => `${loc} — container runs as root. Failure: x. Fix: y.`), '— no route has a rate limit. Failure: x. Fix: y.']) {
    const report = securityReport(text);
    const hidden = checkPrBody(buildPrBody(), { repoDir: os.tmpdir(), reviewMarkdowns: [report] });
    assert.ok(
      hidden.errors.some((e) => /1 open introduced HIGH security finding\(s\), but Unresolved findings has 0/.test(e)),
      `${text}: ${hidden.errors.join('; ')}`
    );
  }
  assert.deepEqual(parseReviewFindings(securityReport('— no route has a rate limit, see lib/db.js:10. Failure: x.')).map((f) => f.location), [null]);
});

test('checkPrBody --review-file: findings are matched across reports by ID only', () => {
  const report = (introduced, extra = '') => `## Code Review — 1 file
**Verdict:** ISSUES (MEDIUM)
**Fix loop:** NOT REQUIRED

### Introduced
${introduced}

### Existing
${extra || 'None'}
`;
  const cart = (id, what) => `- **[MEDIUM]** (code-reviewer) ${id} lib/cart.js:11 — ${what}. Failure: x. Fix: y. → not contained: scope — #40 never asked`;
  const first = report(cart('F1', 'total not rounded to cents'));
  const body = (n) =>
    buildPrBody({
      riskLevel: 'HIGH (findings)',
      gates: allPassGates({ 'Code review': 'ISSUES (MEDIUM)' }),
      needsHumanReview: 'Unresolved MEDIUM findings',
      unresolved: Array.from({ length: n }, (_, i) => `- [MEDIUM] (code-reviewer) \`lib/cart.js:11\` — finding ${i + 1} — not contained: scope — #40 never asked`).join('\n'),
    });
  const opts = (reviews) => ({ repoDir: os.tmpdir(), reviewMarkdowns: reviews });
  const twoOpen = /2 open introduced MEDIUM finding\(s\) that are not security findings, but Unresolved findings lists 1/;

  // A new F2 in the same file does not stand in for F1, left out (a) or moved to Existing (b).
  const omitted = report(cart('F2', 'discount applied twice on refunds'));
  const moved = report(cart('F2', 'discount applied twice on refunds'), '- **[MEDIUM]** (code-reviewer) F1 lib/cart.js:11 — total not rounded to cents; came from another branch. Failure: x. Fix: y.');
  for (const later of [omitted, moved]) {
    const res = checkPrBody(body(1), opts([first, later]));
    assert.ok(res.errors.some((e) => twoOpen.test(e)), res.errors.join('; '));
    assert.equal(checkPrBody(body(2), opts([first, later])).ok, true);
  }

  // Several reports with no IDs: no fallback match, and the error says what is missing.
  const noIds = checkPrBody(body(1), opts([first.replace(' F1 ', ' '), omitted.replace(' F2 ', ' ')]));
  assert.ok(noIds.errors.some((e) => /code-reviewer report 1 of 2 has 1 Introduced or Resolved finding\(s\) with no ID \(F<n> right after the sources\)/.test(e)), noIds.errors.join('; '));
  assert.ok(noIds.errors.some((e) => /code-reviewer report 2 of 2 has 1/.test(e)), noIds.errors.join('; '));
  // One report with no IDs is accepted.
  assert.equal(checkPrBody(body(1), opts([first.replace(' F1 ', ' ')])).ok, true);

  // An ID twice in a report, or a resolved ID reused, is an error.
  const dup = checkPrBody(body(2), opts([report([cart('F1', 'a'), cart('F1', 'b')].join('\n'))]));
  assert.ok(dup.errors.some((e) => /code-reviewer report 1 of 1 puts F1 on more than one finding/.test(e)), dup.errors.join('; '));
  const resolved = report('None').replace('### Existing\nNone', '### Existing\nNone\n\n### Resolved (re-review only)\n- **[MEDIUM]** (code-reviewer) F1 lib/cart.js:12 — fixed in 1234abc');
  const reused = checkPrBody(body(1), opts([first, resolved, report(cart('F1', 'discount applied twice on refunds'))]));
  assert.ok(reused.errors.some((e) => /code-reviewer report 3 of 3 reuses F1, a finding an earlier report resolved/.test(e)), reused.errors.join('; '));
  // The Resolved line repeated in the next report is not a reuse.
  const repeated = checkPrBody(body(1), opts([first, resolved, resolved]));
  assert.ok(!repeated.errors.some((e) => /reuses F1/.test(e)), repeated.errors.join('; '));
});

test('parseReviewFindings: /security-review source counts as security without the tag', () => {
  const f = parseReviewFindings(
    '### Introduced\n- **[MEDIUM]** (/security-review, code-reviewer) src/a.js:3 — x. → must fix\n'
  );
  assert.equal(f.length, 1);
  assert.equal(f[0].isSecurity, true);
  assert.equal(f[0].location, 'src/a.js:3');
});

test('checkPrBody CLI: ship mode requires --review-file when Code review has a verdict; a missing file exits 2', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prbody-review-'));
  const bodyFile = path.join(dir, 'body.md');
  const reviewFile = path.join(dir, 'review.md');
  fs.writeFileSync(
    bodyFile,
    pageSizeBody(['- [LOW] (code-reviewer) `lib/paginate.js:5` — pageSize has no upper bound — not contained: contract — x', CURSOR_BULLET].join('\n'))
  );
  fs.writeFileSync(reviewFile, PAGESIZE_REVIEW);
  const log = console.log;
  console.log = () => {};
  try {
    assert.equal(checkPrBodyMain(['--body-file', bodyFile, '--repo', dir]), 1);
    const noReport = checkPrBody(fs.readFileSync(bodyFile, 'utf8'), { repoDir: dir, reviewMarkdowns: [] });
    assert.ok(noReport.errors.some((e) => /no code-reviewer report was given/.test(e)), noReport.errors.join('; '));
    assert.ok(
      !checkPrBody(fs.readFileSync(bodyFile, 'utf8'), { repoDir: dir, reviewMarkdowns: [], outsideShipMode: true }).errors.some((e) => /no code-reviewer report/.test(e))
    );
    assert.equal(checkPrBodyMain(['--body-file', bodyFile, '--repo', dir, '--review-file', reviewFile]), 1);
  } finally {
    console.log = log;
  }
  const err = console.error;
  console.error = () => {};
  try {
    assert.equal(checkPrBodyMain(['--body-file', bodyFile, '--repo', dir, '--review-file', path.join(dir, 'nope.md')]), 2);
  } finally {
    console.error = err;
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('checkPrBody --review-file: a Resolved entry without "fixed in <sha>" wording leaves the finding open', () => {
  for (const by of ['the defaced header is no longer emitted', 'withdrawn, see issue 12345678']) {
    const reReview = dbReReview(
      '',
      [
        `- **[HIGH]** [security] (code-reviewer) F1 lib/db.js:12 — ${by}`,
        '- **[HIGH]** [security] (code-reviewer) F2 lib/db.js:33 — fixed in 1234abc',
      ].join('\n')
    );
    const res = checkPrBody(dbBody('None'), { repoDir: os.tmpdir(), reviewMarkdowns: [DB_REVIEW, reReview] });
    assert.ok(
      res.errors.some((e) => /1 open introduced HIGH security finding\(s\), but Unresolved findings has 0/.test(e)),
      `${by}: ${res.errors.join('; ')}`
    );
  }
});
