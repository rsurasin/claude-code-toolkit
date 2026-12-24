'use strict';

const test = require('node:test');
const assert = require('node:assert');
const risk = require('./risk');

// The rubric as the plan states it, row by row, written independently of
// computeRisk so the truth table checks one against the other.
function spec({ door, tests, runtime, behaviorChanged, openWorst, acceptedWorst, perf }) {
  const atLeast = (sev, min) => sev !== null && risk.RANK[sev] >= risk.RANK[min];
  const gap = tests === 'NOT RUN' || (runtime === 'NOT RUN' && behaviorChanged);
  if (tests === 'FAIL') return 'CRITICAL';
  if (openWorst === 'CRITICAL') return 'CRITICAL';
  if (perf === 'open') return 'CRITICAL';
  if (door && (atLeast(openWorst, 'MEDIUM') || gap)) return 'CRITICAL';
  if (door) return 'HIGH';
  if (gap) return 'HIGH';
  if (openWorst === 'HIGH') return 'HIGH';
  if (atLeast(acceptedWorst, 'HIGH') || perf === 'accepted') return 'HIGH';
  if (openWorst === 'MEDIUM' || acceptedWorst === 'MEDIUM') return 'MEDIUM';
  return 'LOW';
}

const SEVS = [null, 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

test('truth table: every combination of inputs matches the rubric', () => {
  let rows = 0;
  for (const door of [false, true])
    for (const tests of risk.TESTS)
      for (const runtime of risk.RUNTIME)
        for (const behaviorChanged of [true, false])
          for (const openWorst of SEVS)
            for (const acceptedWorst of SEVS)
              for (const perf of [null, 'open', 'accepted'])
                for (const existingCritical of [false, true]) {
                  const findings = [];
                  if (openWorst) findings.push({ id: 'F1', status: 'introduced', severity: openWorst });
                  if (acceptedWorst) findings.push({ id: 'F2', status: 'introduced', severity: acceptedWorst });
                  if (perf) findings.push({ id: 'F9', status: 'introduced', severity: 'HIGH', perf_regression: true });
                  // Existing findings, and resolved ones, never raise the level.
                  if (existingCritical) {
                    findings.push({ id: 'F3', status: 'existing', severity: 'CRITICAL', security: true });
                    findings.push({ id: 'F4', status: 'resolved', severity: 'CRITICAL' });
                  }
                  const got = risk.computeRisk({
                    findings,
                    accepted: [...(acceptedWorst ? ['F2'] : []), ...(perf === 'accepted' ? ['F9'] : [])],
                    tests,
                    runtime,
                    behaviorChanged,
                    oneWay: { one_way: door },
                  });
                  const want = spec({ door, tests, runtime, behaviorChanged, openWorst, acceptedWorst, perf });
                  assert.strictEqual(
                    got.level,
                    want,
                    JSON.stringify({ door, tests, runtime, behaviorChanged, openWorst, acceptedWorst, perf, existingCritical, got })
                  );
                  assert.ok(got.level === 'LOW' ? got.reasons.length === 0 : got.reasons.length > 0, 'a raised level says why');
                  rows++;
                }
  assert.strictEqual(rows, 2 * 3 * 3 * 2 * 5 * 5 * 3 * 2);
});

test('fixed rows: the cases the plan names, with their labels', () => {
  const r = (over) => risk.computeRisk({ findings: [], tests: 'PASS', runtime: 'PASS', oneWay: { one_way: false }, ...over });
  const intro = (severity, id = 'F1') => ({ id, status: 'introduced', severity });

  assert.strictEqual(r({}).label, 'LOW');
  // Open LOW findings never raise the level.
  assert.strictEqual(r({ findings: [intro('LOW'), intro('LOW', 'F2')] }).label, 'LOW');
  assert.strictEqual(r({ findings: [intro('MEDIUM')] }).label, 'MEDIUM (findings)');
  assert.strictEqual(r({ findings: [intro('HIGH')] }).label, 'HIGH (findings)');
  assert.strictEqual(r({ findings: [intro('CRITICAL')] }).label, 'CRITICAL (findings)');
  // Runtime verification: NOT RUN with changed behavior is HIGH; N/A, or NOT RUN on a docs-only diff, is not a gap.
  assert.strictEqual(r({ runtime: 'NOT RUN' }).label, 'HIGH (unverified)');
  assert.strictEqual(r({ runtime: 'N/A' }).label, 'LOW');
  assert.strictEqual(r({ runtime: 'NOT RUN', behaviorChanged: false }).label, 'LOW');
  // One-way doors.
  assert.strictEqual(r({ oneWay: { one_way: true } }).label, 'HIGH (one-way)');
  assert.strictEqual(r({ oneWay: { one_way: true }, findings: [intro('LOW')] }).label, 'HIGH (one-way)');
  assert.strictEqual(r({ oneWay: { one_way: true }, findings: [intro('MEDIUM')] }).label, 'CRITICAL (one-way, findings)');
  assert.strictEqual(r({ oneWay: { one_way: true }, runtime: 'NOT RUN' }).label, 'CRITICAL (one-way, unverified)');
  // Failing tests.
  assert.strictEqual(r({ tests: 'FAIL' }).label, 'CRITICAL (failing)');
  // An accepted HIGH keeps the PR at HIGH; an accepted CRITICAL drops to HIGH, not below.
  assert.strictEqual(r({ findings: [intro('HIGH')], accepted: ['F1'] }).label, 'HIGH (findings)');
  assert.strictEqual(r({ findings: [intro('CRITICAL')], accepted: ['f1'] }).level, 'HIGH');
  // An accepted finding on a one-way door doesn't make it CRITICAL.
  assert.strictEqual(r({ oneWay: { one_way: true }, findings: [intro('HIGH')], accepted: ['F1'] }).level, 'HIGH');
  // Existing findings never raise the level.
  assert.strictEqual(r({ findings: [{ id: 'F1', status: 'existing', severity: 'CRITICAL', security: true }] }).label, 'LOW');
});

test('computeRisk rejects unknown inputs instead of guessing', () => {
  const ok = { findings: [], tests: 'PASS', runtime: 'PASS', oneWay: { one_way: false } };
  assert.strictEqual(risk.computeRisk(ok).level, 'LOW');
  assert.throws(() => risk.computeRisk({ ...ok, tests: 'GREEN' }), /tests must be one of/);
  assert.throws(() => risk.computeRisk({ ...ok, runtime: 'SKIPPED' }), /runtime must be one of/);
  assert.throws(() => risk.computeRisk({ ...ok, findings: [{ id: 'F1', status: 'introduced', severity: 'BAD' }] }), /unknown severity/);
  // An input the caller didn't look up never reads as all clear.
  const without = (key) => { const o = { ...ok }; delete o[key]; return o; };
  assert.throws(() => risk.computeRisk(without('tests')), /tests must be one of PASS, FAIL, NOT RUN, got undefined/);
  assert.throws(() => risk.computeRisk(without('runtime')), /runtime must be one of PASS, NOT RUN, N\/A, got undefined/);
  assert.throws(() => risk.computeRisk(without('findings')), /findings must be a list/);
  assert.throws(() => risk.computeRisk(without('oneWay')), /oneWay must be oneWayDoor\(\)'s result/);
  assert.throws(() => risk.computeRisk({ ...ok, oneWay: {} }), /oneWay must be oneWayDoor\(\)'s result/);
  assert.throws(() => risk.computeRisk(), /findings must be a list/);
});

test('parseOneWayPaths reads the backticked patterns under the heading only', () => {
  const md = [
    '# Review rules',
    '- `not/this.md` is outside the section',
    '## One-way-door paths',
    '',
    '- `.claude-plugin/` (the manifests)',
    '- `ci/**` and `skills/*/scripts/review-report.js`',
    '```',
    '- `fenced/ignored`',
    '```',
    'Prose with `inline` is not a bullet.',
    '## Next',
    '- `after/heading`',
  ].join('\n');
  assert.deepStrictEqual(risk.parseOneWayPaths(md), ['.claude-plugin/', 'ci/**', 'skills/*/scripts/review-report.js']);
  assert.deepStrictEqual(risk.parseOneWayPaths(''), []);
});

test('globToRegExp: folders, single and double stars, unanchored names', () => {
  const m = (pattern, file) => risk.globToRegExp(pattern).test(file);
  assert.ok(m('supabase/migrations/', 'supabase/migrations/001_init.sql'));
  assert.ok(m('supabase/migrations/', 'supabase/migrations/a/b.sql'));
  assert.ok(!m('supabase/migrations/', 'supabase/seed.sql'));
  // A folder with only a trailing `/` matches at any depth, as in .gitignore;
  // a `/` before it, or a leading one, anchors it to the root.
  assert.ok(m('migrations/', 'migrations/001.sql'));
  assert.ok(m('migrations/', 'db/migrations/001.sql'));
  assert.ok(m('migrations/', 'apps/api/db/migrations/a/b.sql'));
  assert.ok(!m('migrations/', 'db/migrations.sql'));
  assert.ok(!m('supabase/migrations/', 'apps/supabase/migrations/001.sql'));
  assert.ok(!m('/migrations/', 'db/migrations/001.sql'));
  assert.ok(m('/migrations/', 'migrations/001.sql'));
  assert.ok(!m('migrations/', 'migrations'));
  // Without the trailing `/`, a name matches the file or everything in
  // the folder of that name.
  assert.ok(m('supabase/migrations', 'supabase/migrations/001.sql'));
  assert.ok(m('supabase/migrations', 'supabase/migrations/a/b.sql'));
  assert.ok(m('migrations', 'db/migrations/001.sql'));
  assert.ok(m('migrations', 'migrations'));
  assert.ok(!m('migrations', 'db/migrations.sql'));
  assert.ok(!m('supabase/migrations', 'supabase/migrations2/001.sql'));
  assert.ok(m('ci/*.js', 'ci/risk.js') && !m('ci/*.js', 'ci/risk.json'));
  assert.ok(m('skills/*/scripts/risk.js', 'skills/x/scripts/risk.js'));
  assert.ok(!m('skills/*/scripts/risk.js', 'skills/x/y/scripts/risk.js'));
  assert.ok(m('**/auth/**', 'internal/auth/jwt.go'));
  assert.ok(m('**/auth/**', 'auth/jwt.go'));
  assert.ok(m('package.json', 'package.json'));
  assert.ok(m('package.json', 'apps/web/package.json'));
  assert.ok(!m('/package.json', 'apps/web/package.json'));
  assert.ok(m('openapi.yaml', 'openapi.yaml'));
  assert.ok(!m('openapi.yaml', 'openapi.yaml.bak'));
  assert.ok(m('file?.txt', 'file1.txt') && !m('file?.txt', 'file12.txt'));
  assert.ok(m('a.b', 'a.b') && !m('a.b', 'axb'));
});

test('oneWayDoor: any source makes it one-way; only a code owner /two-way overrides', () => {
  const door = (input) => risk.oneWayDoor({ reviewer: {}, author: {}, ...input });
  const reviewMd = '## One-way-door paths\n- `migrations/`\n';
  const none = door({ changedPaths: ['src/a.js'], reviewMd });
  assert.strictEqual(none.one_way, false);
  assert.strictEqual(none.flagged, false);

  const byPath = door({ changedPaths: ['src/a.js', 'migrations/002.sql'], reviewMd });
  assert.strictEqual(byPath.one_way, true);
  assert.deepStrictEqual(byPath.sources, [{ source: 'paths', detail: ['`migrations/002.sql` matches `migrations/`'] }]);

  const byPaths = door({ changedPaths: ['ci/a.js', 'migrations/002.sql', 'ci/b.js'], reviewMd: `${reviewMd}- \`ci/\`\n` });
  assert.deepStrictEqual(byPaths.sources[0].detail, ['2 files match `ci/`', '`migrations/002.sql` matches `migrations/`']);

  const byReviewer = door({ changedPaths: ['src/a.js'], reviewMd, reviewer: { one_way_door: true, one_way_reason: 'drops a column' } });
  assert.strictEqual(byReviewer.one_way, true);
  assert.deepStrictEqual(byReviewer.sources, [{ source: 'reviewer', detail: ['drops a column'] }]);

  const byAuthor = door({ changedPaths: [], reviewMd: '', author: { one_way_door: true } });
  assert.strictEqual(byAuthor.one_way, true);
  assert.deepStrictEqual(byAuthor.sources, [{ source: 'author', detail: ['no reason given'] }]);

  // No source can say two-way: a reviewer's false doesn't cancel a path match.
  const mixed = door({ changedPaths: ['migrations/1.sql'], reviewMd, reviewer: { one_way_door: false }, author: { one_way_door: false } });
  assert.strictEqual(mixed.one_way, true);

  const overridden = door({ changedPaths: ['migrations/1.sql'], reviewMd, twoWay: { author: 'owner', reason: 'seed data only' } });
  assert.strictEqual(overridden.one_way, false);
  assert.strictEqual(overridden.flagged, true);
  assert.deepStrictEqual(overridden.override, { author: 'owner', reason: 'seed data only' });
  // An override with nothing flagged records nothing.
  assert.strictEqual(door({ changedPaths: [], reviewMd: '', twoWay: { author: 'owner', reason: 'x' } }).override, null);
  // A failed lookup of the changed paths or REVIEW.md throws instead of matching nothing.
  assert.throws(() => door({ reviewMd }), /changedPaths must be a list/);
  assert.throws(() => door({ changedPaths: ['migrations/1.sql'] }), /reviewMd must be REVIEW\.md's text/);
  // So does leaving out who else could have flagged it.
  assert.throws(() => risk.oneWayDoor({ changedPaths: [], reviewMd: '', author: {} }), /reviewer must be the reviewer's data/);
  assert.throws(() => risk.oneWayDoor({ changedPaths: [], reviewMd: '', reviewer: {} }), /author must be the author's data/);
  assert.throws(() => risk.oneWayDoor(), /changedPaths must be a list/);
});

test('parseCodeowners collects user logins from every rule', () => {
  const text = '# comment\n* @Owner @org/team\n/docs/ @writer someone@example.com # trailing\n\n';
  assert.deepStrictEqual([...risk.parseCodeowners(text)].sort(), ['owner', 'writer']);
  assert.strictEqual(risk.parseCodeowners('').size, 0);
});

test('parseOverrides: code owners only, reasons required, the latest /two-way wins', () => {
  const owners = new Set(['owner']);
  const by = (login, body, minute, over = {}) => ({ id: `IC_${minute}`, author: { __typename: 'User', login }, body, createdAt: `2026-12-19T10:0${minute}:00Z`, lastEditedAt: null, ...over });
  const comments = [
    by('Owner', 'Looks fine.\n/accept F2 the retry is idempotent upstream', 0),
    by('teammate', '/accept F3 I think it is fine', 1),
    by('owner', '/accept F4', 2),
    by('owner', '/accept nonsense reason', 3),
    by('owner', '/two-way', 4),
    by('owner', '/two-way seed data only', 5),
    by('owner', '/two-way the migration is additive', 6),
    by('owner', 'a line mentioning /accept F9 mid-sentence is not a command', 7),
    by('owner', '/accept F5 it is fine', 8, { lastEditedAt: '2026-12-19T11:00:00Z' }),
    by('owner', '/two-way not a person', 9, { author: { __typename: 'Bot', login: 'owner' } }),
    by('owner', '/accept F6 no author', 9, { author: null }),
  ];
  const o = risk.parseOverrides(comments, owners);
  assert.deepStrictEqual([...o.accepts.keys()], ['F2']);
  assert.deepStrictEqual(o.accepts.get('F2'), { id: 'F2', author: 'owner', reason: 'the retry is idempotent upstream', at: '2026-12-19T10:00:00Z', comment: 'IC_0', said: '/accept F2 the retry is idempotent upstream' });
  assert.deepStrictEqual(o.twoWay, { author: 'owner', reason: 'the migration is additive', at: '2026-12-19T10:06:00Z', comment: 'IC_6', said: '/two-way the migration is additive' });
  assert.deepStrictEqual(
    o.ignored.map((i) => `${i.author} ${i.command}: ${i.why}`),
    [
      'teammate /accept: not a code owner',
      'owner /accept: needs a reason after F4',
      'owner /accept: needs a finding ID (F1, F2, …)',
      'owner /two-way: needs a reason',
      'owner /accept: the comment was edited after it was posted; post the command in a new comment',
      'owner /two-way: not a code owner',
      'an unknown author /accept: not a code owner',
    ]
  );
});

test("this repo's REVIEW.md lists one-way-door paths the risk script can read", () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const md = fs.readFileSync(path.join(__dirname, '..', '..', 'REVIEW.md'), 'utf8');
  assert.ok(risk.parseOneWayPaths(md).length > 0, 'REVIEW.md has a "One-way-door paths" section with backticked patterns');
  assert.strictEqual(risk.oneWayDoor({ changedPaths: ['README.md', 'ci/reviewer.md'], reviewMd: md, reviewer: {}, author: {} }).one_way, true);
  assert.strictEqual(risk.oneWayDoor({ changedPaths: ['README.md', 'docs/agentic-loop.html'], reviewMd: md, reviewer: {}, author: {} }).one_way, false);
});
