'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const {
  computeRiskLevel,
  main: verifyRiskMain,
} = require('./verify-risk-level');
const {
  isHarnessFile,
  scanForSecrets,
  checkProse,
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

test('scanForSecrets: catches .env secret leaks without printing the secret value', () => {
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

test('scanForSecrets: catches common secret patterns and allows redacted placeholders', () => {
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

test('isHarnessFile: detects nested agent dirs, .clinerules/, .golangci.toml, tslint.json, rustfmt.toml', () => {
  assert.equal(isHarnessFile('packages/api/.claude/rules/testing.md'), true);
  assert.equal(isHarnessFile('packages/api/.agents/rules/testing.md'), true);
  assert.equal(isHarnessFile('packages/api/.cursor/rules/style.mdc'), true);
  assert.equal(isHarnessFile('.clinerules/project.md'), true);
  assert.equal(isHarnessFile('.golangci.toml'), true);
  assert.equal(isHarnessFile('tslint.json'), true);
  assert.equal(isHarnessFile('rustfmt.toml'), true);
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

test('isHarnessFile: expanded lint configs', () => {
  assert.equal(isHarnessFile('.swiftlint.yml'), true);
  assert.equal(isHarnessFile('.pre-commit-config.yaml'), true);
  assert.equal(isHarnessFile('.clang-tidy'), true);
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

// --- checkProse: the checks left on model-written prose ---

function secReport(findings) {
  return { schema: 'code-review/v1', kind: 'review', findings, dropped: [], gaps: [] };
}

test('checkProse: a .claude/dev/ trace fails', () => {
  const errs = checkProse('Tracked in `.claude/dev/features/2026-12-05-json/`.', { repoDir: null });
  assert.ok(errs.some((e) => /Dev-tasks leak \(line 1\)/.test(e)));
});

test('checkProse: a security finding location in the body fails, unless a non-security finding shares it', () => {
  const sec = { id: 'F1', severity: 'HIGH', security: true, file: 'lib/db.js', line: '12' };
  const other = { id: 'F2', severity: 'LOW', security: false, file: 'lib/db.js', line: '12' };
  const body = 'The fix to `./lib/db.js:12` binds the query.';
  assert.ok(checkProse(body, { repoDir: null, reports: [secReport([sec])] }).some((e) => /location of a HIGH security finding \(F1\)/.test(e)));
  assert.deepEqual(checkProse(body, { repoDir: null, reports: [secReport([sec, other])] }), []);
  assert.deepEqual(checkProse('lib/db.js:120 is unrelated', { repoDir: null, reports: [secReport([sec])] }), []);
});

test('checkProse: the bare file of a security finding fails only in the private text', () => {
  const sec = { id: 'F1', severity: 'MEDIUM', security: true, file: 'lib/db.js', line: '12' };
  assert.deepEqual(checkProse('Changes touch lib/db.js.', { repoDir: null, reports: [secReport([sec])] }), []);
  const errs = checkProse('Changes touch lib/db.js.', { repoDir: null, reports: [secReport([sec])], privateText: 'check lib/db.js' });
  assert.ok(errs.some((e) => /Needs human review item names the file/.test(e)));
});

test('checkProse: a later non-security copy of a security finding exempts nothing', () => {
  const sec = { id: 'F2', severity: 'CRITICAL', security: true, file: 'lib/legacy.js', line: '40' };
  const copy = { ...sec, security: false };
  const errs = checkProse('Existing: `lib/legacy.js:40` is unsafe.', { repoDir: null, reports: [secReport([sec]), secReport([copy])] });
  assert.ok(errs.some((e) => /location of a CRITICAL security finding \(F2\)/.test(e)));
});

test('checkProse: the file of a security finding with no line fails in the prose', () => {
  const sec = { id: 'F1', severity: 'HIGH', security: true, file: 'package.json', line: null };
  const errs = checkProse('Bumped the vulnerable package in package.json.', { repoDir: null, reports: [secReport([sec])] });
  assert.ok(errs.some((e) => /names the file of a HIGH security finding \(F1\)/.test(e)));
  assert.deepEqual(checkProse('Rendered list: package.json', { repoDir: null, reports: [secReport([sec])], proseText: 'nothing here' }), []);
  const other = { id: 'F2', severity: 'LOW', security: false, file: 'package.json', line: null };
  assert.deepEqual(checkProse('Bumped package.json.', { repoDir: null, reports: [secReport([sec, other])] }), []);
});

test('check-pr-body CLI: prose checks with --review-file; exit 0/1/2', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-prose-'));
  try {
    const script = path.join(__dirname, 'check-pr-body.js');
    const body = path.join(tmp, 'body.md');
    const rep = path.join(tmp, 'r.json');
    fs.writeFileSync(rep, JSON.stringify(secReport([
      { id: 'F1', status: 'introduced', severity: 'HIGH', security: true, sources: ['code-reviewer'], file: 'lib/db.js', line: 12, what: 'sql', call: 'contained' },
    ])));
    const run = (args) => {
      try {
        return { code: 0, out: execFileSync('node', [script, ...args], { cwd: tmp, encoding: 'utf8', stdio: 'pipe' }) };
      } catch (err) {
        return { code: err.status, out: `${err.stdout}${err.stderr}` };
      }
    };
    fs.writeFileSync(body, '## Summary\nFixes the query in lib/db.js:12.\n');
    let r = run(['--body-file', body, '--review-file', rep]);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /FAIL: .*1 check/);
    fs.writeFileSync(body, '## Summary\nFixes the query.\n');
    r = run(['--body-file', body, '--review-file', rep]);
    assert.equal(r.code, 0, r.out);
    r = run(['--body-file', path.join(tmp, 'missing.md')]);
    assert.equal(r.code, 2);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('docs: the JSON examples in code-reviewer.md and this SKILL.md pass the scripts', () => {
  const root = path.join(__dirname, '..', '..', '..');
  const block = (file) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8').match(/```json\n([\s\S]*?)\n```/)[1]);
  const { validateReport } = require('./review-report');
  const { validateInput } = require('./render-pr-body');
  assert.deepEqual(validateReport(block('agents/code-reviewer.md')).errors, []);
  assert.deepEqual(validateInput(block('skills/pr-description/SKILL.md')), []);
});
