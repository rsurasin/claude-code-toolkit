'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { scanForSecrets } = require('./secrets');

/** A PR body around the text under test. */
const buildPrBody = ({ changes = 'Adds a status check.', output = 'ok' }) => `## Summary\nAdds a status check.\n\n## Changes\n${changes}\n\n## Output\n${output}\n`;

test('catches .env secret leaks without printing the secret value', () => {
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

test('catches common secret patterns and allows redacted placeholders', () => {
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

test('ignores short/common dev .env values, catches symlinked .env, .envrc, and quoted inline comments', () => {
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

test('catches all widened patterns and hybrid .env values without prose false positives', () => {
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

test('catches non-word-boundary tokens, skips .env.*.example, allows Bearer prose & redacted Set-Cookie', () => {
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

test('a token after a written-out escape is caught', () => {
  const token = `ghp_${'a1B2c3D4e5'.repeat(3)}`;
  for (const before of ['\\n', '\\t', '\\r', '\\v', '\\0', '\\x09', '\\u0009', '%09']) {
    const issues = scanForSecrets(buildPrBody({ output: `{"log": "ok${before}${token}"}` }), null);
    assert.equal(issues.length, 1, before);
    assert.ok(!issues[0].includes(token), before);
  }
  assert.deepEqual(scanForSecrets(buildPrBody({ output: `ok${token}` }), null), [], 'inside a word it is not a token');
});

test('linear performance on long token-like lines (no regex backtracking hang)', () => {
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

test('ignores mid-word secret prefixes and ordinary Bearer / auth / cookie prose', () => {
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
