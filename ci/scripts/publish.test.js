'use strict';

const test = require('node:test');
const assert = require('node:assert');
const pub = require('./publish');
const risk = require('./risk');

const BOT = 'claude-reborn[bot]';
const HEAD = 'a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0';

function roundComment(state, over = {}) {
  return {
    id: over.id || `IC_${state.round}`,
    author: { __typename: 'Bot', login: 'claude-reborn' },
    body: `## Claude review — round ${state.round}\n\n${pub.encodeState(state)}`,
    createdAt: `2026-12-19T10:0${state.round}:00Z`,
    lastEditedAt: null,
    ...over,
  };
}

const finding = (over = {}) => ({
  id: 'F1',
  status: 'introduced',
  severity: 'MEDIUM',
  security: false,
  file: 'src/a.js',
  line: 10,
  what: 'retries double-charge',
  impact: 'paying users',
  consequence: 'charged twice',
  blast_radius: 'one user',
  trigger: 'a retry after a timeout',
  evidence: 'traced',
  reversible: true,
  fix: 'make the charge idempotent',
  ...over,
});

// needsHumanReview's inputs with none of anything, passed explicitly.
const needsInput = (over = {}) => ({ findings: [], oneWay: null, gaps: [], changedPaths: [], scope: null, ignored: [], fixRounds: 0, publicRepo: true, ...over });

test('state round-trips through the hidden marker; a broken marker is an error', () => {
  const state = { round: 1, head_sha: HEAD, findings: [] };
  assert.deepStrictEqual(pub.decodeState(`text ${pub.encodeState(state)} more`), state);
  assert.strictEqual(pub.decodeState('no marker here'), null);
  assert.match(pub.decodeState(`<!-- ${pub.MARKER} !!! -->`).error, /malformed/);
  assert.match(pub.decodeState(`<!-- ${pub.MARKER} ${Buffer.from('{bad').toString('base64')} -->`).error, /does not parse/);
});

test('readRounds trusts only unedited round comments by the review App, in sequence', () => {
  const r1 = roundComment({ round: 1, head_sha: HEAD, findings: [] });
  const r2 = roundComment({ round: 2, head_sha: HEAD, findings: [] });
  const human = { id: 'IC_h', author: { __typename: 'User', login: 'owner' }, body: 'Looks good', createdAt: '2026-12-19T10:05:00Z', lastEditedAt: null };
  const ok = pub.readRounds([r2, human, r1], { botLogin: BOT });
  assert.deepStrictEqual(ok.errors, []);
  assert.deepStrictEqual(ok.ignored, []);
  assert.deepStrictEqual(ok.rounds.map((r) => r.round), [1, 2]);

  // Anyone else's comment that carries the marker (say, a quoted round) is
  // never state: it is listed, and the review doesn't fail on it.
  const forged = { ...roundComment({ round: 2, head_sha: HEAD }), author: { __typename: 'User', login: 'owner' } };
  const quoted = pub.readRounds([r1, forged], { botLogin: BOT });
  assert.deepStrictEqual(quoted.errors, []);
  assert.deepStrictEqual(quoted.rounds.map((r) => r.round), [1]);
  assert.deepStrictEqual(quoted.ignored, [{ author: 'owner', command: 'a review-round marker', why: "only claude-reborn's round comments carry review state" }]);
  assert.deepStrictEqual(pub.needsHumanReview(needsInput({ ignored: quoted.ignored })), [
    "ignored a review-round marker from @owner: only claude-reborn's round comments carry review state",
  ]);

  // The account type counts, not only the login.
  const sameName = roundComment({ round: 2, head_sha: HEAD }, { author: { __typename: 'User', login: 'claude-reborn' } });
  assert.deepStrictEqual(pub.readRounds([r1, sameName], { botLogin: BOT }).rounds.map((r) => r.round), [1]);

  const edited = roundComment({ round: 1, head_sha: HEAD }, { lastEditedAt: '2026-12-19T11:00:00Z' });
  assert.match(pub.readRounds([edited], { botLogin: BOT }).errors.join('\n'), /was edited/);

  // `gh pr view --json comments` gives only `includesCreatedEdit` and the
  // REST API nothing: without `lastEditedAt`, the round isn't trusted.
  const { lastEditedAt, ...unknownEdit } = roundComment({ round: 1, head_sha: HEAD });
  const noField = pub.readRounds([unknownEdit, { ...unknownEdit, id: 'IC_rest', last_edited_at: null }], { botLogin: BOT });
  assert.deepStrictEqual(noField.rounds, []);
  assert.match(noField.errors.join('\n'), /IC_1 doesn't say whether it was edited: fetch comments through GraphQL with lastEditedAt/);
  assert.match(noField.errors.join('\n'), /IC_rest doesn't say whether it was edited/);

  const gap = roundComment({ round: 3, head_sha: HEAD });
  assert.match(pub.readRounds([r1, gap], { botLogin: BOT }).errors.join('\n'), /not contiguous: comment IC_3 is round 3, expected 2/);

  const noHead = roundComment({ round: 1 });
  assert.match(pub.readRounds([noHead], { botLogin: BOT }).errors.join('\n'), /no head commit/);

  assert.throws(() => pub.readRounds([], {}), /needs the review App's login/);
  // A failed fetch must not read as round 1: missing comments throw.
  assert.throws(() => pub.readRounds(undefined, { botLogin: BOT }), /comments must be the PR's comments \(empty when there are none\), got nothing/);
  assert.throws(() => pub.readRounds(null, { botLogin: BOT }), /comments must be/);
  assert.deepStrictEqual(pub.readRounds([], { botLogin: BOT }), { rounds: [], errors: [], ignored: [] });
});

test('isStale: only the PR head commit gets a round', () => {
  assert.strictEqual(pub.isStale(HEAD, HEAD.toUpperCase()), false);
  assert.strictEqual(pub.isStale('aaaaaaa', HEAD), true);
  assert.strictEqual(pub.isStale(undefined, HEAD), true);
});

test('nextRound records fix rounds and never fails on the count', () => {
  assert.deepStrictEqual(pub.nextRound([]), { round: 1, kind: 'review', fix_rounds: 0 });
  const many = Array.from({ length: 6 }, (_, i) => ({ round: i + 1 }));
  assert.deepStrictEqual(pub.nextRound(many), { round: 7, kind: 're-review', fix_rounds: 6 });
});

test('applyFirstGrades: a grade never drops, introduced stays introduced, a left-out finding stays open', () => {
  const rounds = [
    { round: 1, findings: [{ id: 'F1', status: 'introduced', severity: 'HIGH', perf_regression: true, file: 'src/a.js', line: 10 }, { id: 'F2', status: 'introduced', severity: 'LOW' }, { id: 'F3', status: 'introduced', severity: 'MEDIUM', security: true }] },
    { round: 2, findings: [{ id: 'F2', status: 'resolved', severity: 'LOW' }, { id: 'F3', status: 'introduced', severity: 'MEDIUM', security: true }] },
  ];
  const now = pub.applyFirstGrades(rounds, [
    finding({ id: 'F3', status: 'existing', severity: 'LOW', security: false }),
    finding({ id: 'F4', severity: 'LOW' }),
  ]);
  const byId = Object.fromEntries(now.map((f) => [f.id, f]));
  assert.strictEqual(byId.F3.severity, 'MEDIUM');
  assert.strictEqual(byId.F3.severity_reported, 'LOW');
  assert.strictEqual(byId.F3.status, 'introduced');
  assert.strictEqual(byId.F3.security, true);
  // F1 was left out without being resolved: it stays open at HIGH.
  assert.strictEqual(byId.F1.status, 'introduced');
  assert.strictEqual(byId.F1.severity, 'HIGH');
  assert.strictEqual(byId.F1.not_re_reported, true);
  // Its serious-performance-regression call stays with it, so the risk can't drop.
  assert.strictEqual(byId.F1.perf_regression, true);
  assert.strictEqual(pub.applyFirstGrades(rounds, [finding({ severity: 'HIGH', perf_regression: false })])[0].perf_regression, true);
  assert.strictEqual(pub.stateOf({ round: 3, headSha: HEAD, findings: now, status: 'blocked' }).findings.find((f) => f.id === 'F1').perf_regression, true);
  // F2 was resolved in round 2: it doesn't come back.
  assert.strictEqual(byId.F2, undefined);
  assert.strictEqual(byId.F4.severity, 'LOW');
});

test('scope: the PR body is append-only, with dated entries under "## Scope changes"', () => {
  const body = '## Summary\nDo X.\n\nCloses #7';
  const snap = pub.snapshotScope({ body, issue: { number: 7, title: 'X', body: 'Please do X' } });
  assert.strictEqual(snap.body_length, body.length);
  assert.strictEqual(snap.issue.number, 7);

  const issue = { number: 7, body: 'Please do X' };
  assert.deepStrictEqual(pub.scopeChanges(snap, body, issue), { intact: true, entries: [], flags: [] });

  const appended = `${body}\n\n## Scope changes\n- 2026-12-20 also handle Y\n  because the user asked\n- 2026-12-21: and Z\n`;
  assert.deepStrictEqual(pub.scopeChanges(snap, appended, issue), {
    intact: true,
    entries: [
      { date: '2026-12-20', text: 'also handle Y because the user asked' },
      { date: '2026-12-21', text: 'and Z' },
    ],
    flags: [],
  });

  const editedAbove = body.replace('Do X.', 'Do X and W.');
  const e = pub.scopeChanges(snap, `${editedAbove}\n## Scope changes\n- 2026-12-20 Y`, issue);
  assert.strictEqual(e.intact, false);
  assert.deepStrictEqual(e.entries, []);
  assert.match(e.flags.join('\n'), /edited above the scope log/);

  const outside = pub.scopeChanges(snap, `${body}\nAlso W.`, issue);
  assert.match(outside.flags.join('\n'), /outside a "## Scope changes" section/);

  const undated = pub.scopeChanges(snap, `${body}\n## Scope changes\nsomething`, issue);
  assert.match(undated.flags.join('\n'), /not a dated entry/);

  // A body that already had the log on round 1 can keep appending to it.
  const withLog = `${body}\n## Scope changes\n- 2026-12-19 first`;
  const snap2 = pub.snapshotScope({ body: withLog });
  assert.deepStrictEqual(pub.scopeChanges(snap2, `${withLog}\n- 2026-12-20 second`).entries, [{ date: '2026-12-20', text: 'second' }]);

  const issueEdited = pub.scopeChanges(snap, body, { body: 'Please do X and V' });
  assert.match(issueEdited.flags.join('\n'), /issue #7 was edited after round 1/);

  // Round 1 linked an issue: a missing lookup throws, an unreadable issue is flagged.
  assert.throws(() => pub.scopeChanges(snap, body), /currentIssue must be issue #7 as it is now \(null if it can't be read\), got nothing/);
  assert.match(pub.scopeChanges(snap, body, null).flags.join('\n'), /issue #7 can't be read any more/);
  assert.throws(() => pub.scopeChanges(snap, undefined, issue), /currentBody must be the PR body's text/);
  // With no linked issue on round 1, there is nothing to compare.
  assert.deepStrictEqual(pub.scopeChanges(snap2, withLog).flags, []);
});

test('readAuthorData reads the PR renderer\'s hidden data, or nothing', () => {
  const data = { one_way: true, runtime_verification: 'PASS' };
  const body = `text\n<!-- ${pub.PR_BODY_MARKER} ${Buffer.from(JSON.stringify(data)).toString('base64')} -->`;
  assert.deepStrictEqual(pub.readAuthorData(body), data);
  assert.deepStrictEqual(pub.readAuthorData('nothing'), {});
  assert.deepStrictEqual(pub.readAuthorData(`<!-- ${pub.PR_BODY_MARKER} ${Buffer.from('[1]').toString('base64')} -->`), {});
});

// The pull request files API: one hunk adding lines 10-12, keeping 9 and 13.
const FILES = [
  { filename: 'src/a.js', patch: '@@ -8,4 +9,6 @@ function a() {\n context9\n-old\n+new10\n+new11\n+new12\n context13\n\\ No newline at end of file' },
  { filename: 'bin/blob.png' },
];

test('diffLines: the head-side lines inside each hunk', () => {
  const lines = pub.diffLines(FILES);
  assert.deepStrictEqual([...lines.get('src/a.js')].sort((a, b) => a - b), [9, 10, 11, 12, 13]);
  assert.strictEqual(lines.get('bin/blob.png').size, 0);
});

test('planInline: inline only on diff lines, once per finding, never for withheld or resolved ones', () => {
  const lines = pub.diffLines(FILES);
  const findings = [
    finding({ id: 'F1', line: 10 }),
    finding({ id: 'F2', line: '11-12' }),
    finding({ id: 'F3', line: 40 }), // outside the diff
    finding({ id: 'F4', file: 'src/other.js', line: 1 }), // file not in the diff
    finding({ id: 'F5', line: 10, security: true }),
    finding({ id: 'F6', line: 10, status: 'resolved' }),
    finding({ id: 'F7', line: 10 }), // already has a thread
    finding({ id: 'F8', file: null, line: null }),
  ];
  const publicPlan = pub.planInline(findings, lines, { F7: 'PRRT_7' }, { publicRepo: true });
  assert.deepStrictEqual(publicPlan.inline.map((c) => c.id), ['F1', 'F2']);
  assert.deepStrictEqual(publicPlan.summaryOnly, ['F3', 'F4', 'F5', 'F8']);
  const range = publicPlan.inline.find((c) => c.id === 'F2');
  assert.deepStrictEqual([range.start_line, range.line, range.side], [11, 12, 'RIGHT']);
  assert.match(publicPlan.inline[0].body, /\*\*\[MEDIUM\] F1\*\* — retries double-charge/);
  assert.match(publicPlan.inline[0].body, /Blast radius:\*\* one user/);
  assert.match(publicPlan.inline[0].body, /evidence: traced · reversible/);
  // On a private repo an introduced security finding gets its inline comment.
  const privatePlan = pub.planInline(findings, lines, { F7: 'PRRT_7' }, { publicRepo: false });
  assert.ok(privatePlan.inline.some((c) => c.id === 'F5'));
  // An existing security finding is withheld everywhere.
  const existing = pub.planInline([finding({ id: 'F9', status: 'existing', security: true })], lines, {}, { publicRepo: false });
  assert.deepStrictEqual(existing.summaryOnly, ['F9']);
  // A failed visibility lookup never posts security details.
  assert.throws(() => pub.planInline(findings, lines, {}, {}), /publicRepo must be true or false \(the repo's visibility\), got nothing/);
  assert.throws(() => pub.planInline(findings, lines, {}), /publicRepo must be true or false/);
});

test('withhold: security details never shown on a public repo, nor for existing findings', () => {
  const sec = finding({ security: true, what: 'SQL built from input at src/a.js' });
  assert.deepStrictEqual(pub.withhold(sec, { publicRepo: true }), {
    id: 'F1', status: 'introduced', severity: 'MEDIUM', security: true, withheld: true, what: 'security finding: details withheld on a public repo',
  });
  assert.strictEqual(pub.withhold(sec, { publicRepo: false }), sec);
  assert.match(pub.withhold({ ...sec, status: 'existing' }, { publicRepo: false }).what, /existing security finding: details withheld/);
  assert.strictEqual(pub.withhold(finding(), { publicRepo: true }).withheld, undefined);
  assert.throws(() => pub.withhold(sec, {}), /publicRepo must be true or false/);
  assert.throws(() => pub.isWithheld(sec, { publicRepo: 'public' }), /publicRepo must be true or false/);
});

test('threadsToResolve: only threads whose finding this round reports resolved', () => {
  const threads = { F1: 'PRRT_1', F2: 'PRRT_2', F3: 'PRRT_3' };
  const findings = [finding({ id: 'F1', status: 'resolved' }), finding({ id: 'F2', not_re_reported: true })];
  assert.deepStrictEqual(pub.threadsToResolve(threads, findings), [{ id: 'F1', thread: 'PRRT_1' }]);
});

test('statusOf: guard and review failures first, then blocked on an unaccepted introduced CRITICAL/HIGH', () => {
  assert.strictEqual(pub.statusOf({ guardFailed: true, reviewFailed: true }), 'guard-failed');
  assert.strictEqual(pub.statusOf({ reviewFailed: true }), 'review-failed');
  assert.strictEqual(pub.statusOf({ findings: [finding({ severity: 'HIGH' })] }), 'blocked');
  assert.strictEqual(pub.statusOf({ findings: [finding({ severity: 'HIGH' })], accepted: ['F1'] }), 'clean');
  assert.strictEqual(pub.statusOf({ findings: [finding({ severity: 'MEDIUM' }), finding({ id: 'F2', severity: 'CRITICAL', status: 'existing' })] }), 'clean');
  assert.strictEqual(pub.statusOf({ findings: [] }), 'clean');
  assert.ok(pub.STATUSES.includes(pub.statusOf({ findings: [] })));
  // A review that ran without its findings never reads clean.
  assert.throws(() => pub.statusOf({}), /findings must be a list/);
  assert.throws(() => pub.statusOf(), /findings must be a list/);
});

test('needsHumanReview lists findings, doors, gaps, harness files, scope changes, overrides and fix rounds', () => {
  const accepted = new Map([['F2', { id: 'F2', author: 'owner', reason: 'idempotent upstream' }]]);
  const items = pub.needsHumanReview({
    findings: [finding(), finding({ id: 'F2', severity: 'HIGH' }), finding({ id: 'F3', severity: 'LOW' }), finding({ id: 'F4', disputed: 'not reachable' }), finding({ id: 'F5', security: true, severity: 'LOW' })],
    accepted,
    oneWay: { one_way: false, flagged: true, sources: [{ source: 'paths' }], override: { author: 'owner', reason: 'seed data only' } },
    gaps: ['Runtime verification NOT RUN while behavior changed'],
    changedPaths: ['src/a.js', 'AGENTS.md', '.github/workflows/ci.yml', 'docs/x.md', 'pkg/CLAUDE.md'],
    scope: { entries: [{ date: '2026-12-20', text: 'also Y' }], flags: ['issue #7 was edited after round 1; the review keeps round 1\'s scope'] },
    ignored: [{ author: 'teammate', command: '/accept', why: 'not a code owner' }],
    fixRounds: 2,
    publicRepo: true,
  });
  assert.deepStrictEqual(items, [
    'MEDIUM F1 unresolved',
    'HIGH F2 accepted by @owner: idempotent upstream',
    'MEDIUM F4 unresolved',
    'F4: the reviewer disputes its first grade',
    'one-way door overridden by @owner: seed data only',
    'Runtime verification NOT RUN while behavior changed',
    'issue #7 was edited after round 1; the review keeps round 1\'s scope',
    '1 security finding with details withheld: run a security review locally',
    'agent fix rounds so far: 2',
    'changed harness file: AGENTS.md',
    'changed harness file: pkg/CLAUDE.md',
    'changed harness file: .github/workflows/ci.yml',
    'scope change 2026-12-20: also Y',
    'ignored /accept from @teammate: not a code owner',
  ]);
  assert.deepStrictEqual(pub.needsHumanReview(needsInput()), []);
  // Every input but `accepted` is required: one left out throws instead of
  // dropping its items into "nothing beyond a normal review".
  for (const key of ['findings', 'oneWay', 'gaps', 'changedPaths', 'scope', 'ignored', 'fixRounds', 'publicRepo']) {
    const { [key]: _, ...missing } = needsInput();
    assert.throws(() => pub.needsHumanReview(missing), new RegExp(`^Error: ${key} must be .*, got nothing$`), key);
  }
  assert.throws(() => pub.needsHumanReview(), /findings must be a list/);
  assert.throws(() => pub.needsHumanReview(needsInput({ scope: {} })), /scope must be scopeChanges\(\)'s result/);
});

test('needsHumanReview: a flood of ignored commands or a long entry stays short', () => {
  const flood = Array.from({ length: 3000 }, () => ({ author: 'stranger', command: '/accept', why: 'not a code owner' }));
  const items = pub.needsHumanReview(needsInput({
    findings: [finding()],
    scope: { entries: [{ date: '2026-12-20', text: 'y'.repeat(5000) }], flags: [] },
    ignored: [...flood, { author: 'teammate', command: '/two-way', why: 'not a code owner' }],
  }));
  assert.deepStrictEqual(items.filter((i) => i.startsWith('ignored')), [
    'ignored /accept from @stranger (3000 times): not a code owner',
    'ignored /two-way from @teammate: not a code owner',
  ]);
  assert.strictEqual(items[0], 'MEDIUM F1 unresolved');
  assert.ok(items.every((i) => i.length <= 500), 'every item is cut to 500 characters');
  assert.ok(items[1].endsWith('…'));
});

test('needsHumanReview: each harness file is named, REVIEW.md, AGENTS.md and workflows first, then a count', () => {
  const claude = Array.from({ length: 30 }, (_, i) => `.claude/skills/s${String(i).padStart(2, '0')}/SKILL.md`);
  const items = pub.needsHumanReview(needsInput({ changedPaths: [...claude, '.github/workflows/ci.yml', 'AGENTS.md', 'REVIEW.md', 'src/a.js'] }));
  const harness = items.filter((i) => i.startsWith('changed harness file: '));
  assert.strictEqual(harness.length, 20);
  assert.deepStrictEqual(harness.slice(0, 3), ['changed harness file: REVIEW.md', 'changed harness file: AGENTS.md', 'changed harness file: .github/workflows/ci.yml']);
  assert.strictEqual(items[items.length - 1], 'and 13 more changed harness files');
  assert.ok(!items.some((i) => i.includes('src/a.js')));
});

test('renderSummary: scope entries can\'t push the scope flags out of a shortened summary', () => {
  const scope = {
    entries: Array.from({ length: 400 }, (_, i) => ({ date: '2026-12-20', text: `entry ${i} ${'z'.repeat(400)}` })),
    flags: ['issue #7 was edited after round 1; the review keeps round 1\'s scope'],
  };
  const needs = pub.needsHumanReview(needsInput({ findings: [finding()], scope, changedPaths: ['REVIEW.md'] }));
  const r = pub.renderSummary(summaryInput({ needs }));
  assert.notStrictEqual(r.mode, 'full');
  assert.match(r.text, /- issue #7 was edited after round 1/);
  assert.match(r.text, /- changed harness file: REVIEW\.md/);
  assert.match(r.text, /- and \d+ more, cut to fit the comment limit/);
});

test('renderSummary: a one-way door over many paths, or with long reasons, keeps the findings', () => {
  const changedPaths = Array.from({ length: 1000 }, (_, i) => `supabase/migrations/${String(i).padStart(4, '0')}_change.sql`);
  const oneWay = risk.oneWayDoor({
    changedPaths,
    reviewMd: '## One-way-door paths\n- `supabase/migrations/`\n',
    reviewer: { one_way: true, reason: 'r'.repeat(5000) },
    author: { one_way: true, reason: 'a'.repeat(5000) },
  });
  const r = pub.renderSummary(summaryInput({ oneWay }));
  assert.strictEqual(r.mode, 'full');
  const line = r.text.split('\n').find((l) => l.startsWith('**One-way door:**'));
  assert.match(line, /paths: supabase\/migrations\/0000_change\.sql \(supabase\/migrations\/\),.*, and 995 more/);
  assert.ok(line.length < 2000, `one-way-door line is ${line.length} characters`);
  assert.match(r.text, /### Unresolved findings\n- \*\*\[HIGH\]\*\* F1/);
});

test('renderSummary and inline comments escape every `<` from the author or reviewer', () => {
  const oneWay = risk.oneWayDoor({ changedPaths: [], reviewMd: '', author: { one_way: true, reason: 'adds a table <details><summary>x' } });
  const { text } = pub.renderSummary(summaryInput({
    oneWay,
    needs: ['scope change 2026-12-20: <img src=x> and <details>'],
    findings: [finding({ id: 'F1', what: 'a <b>bold</b> claim', fix: '</details> then <!-- hide -->' })],
  }));
  const shown = text.slice(0, text.lastIndexOf(`<!-- ${pub.MARKER} `));
  assert.doesNotMatch(shown, /</);
  assert.match(shown, /adds a table &lt;details>&lt;summary>x/);
  assert.match(shown, /a &lt;b>bold&lt;\/b> claim/);
  assert.match(shown, /&lt;\/details> then &lt;!-- hide -->/);
  const plan = pub.planInline([finding({ what: '<details>open', fix: '<!-- x -->' })], pub.diffLines(FILES), {}, { publicRepo: false });
  assert.doesNotMatch(plan.inline[0].body, /</);
});

test('renderSummary: a long Needs human review list is cut in the shorter forms, never the findings', () => {
  const long = 'x'.repeat(2000);
  const findings = Array.from({ length: 30 }, (_, i) => finding({ id: `F${i + 1}`, impact: long, consequence: long }));
  const needs = Array.from({ length: 400 }, (_, i) => `scope change 2026-12-20: entry ${i} ${'z'.repeat(400)}`);
  const r = pub.renderSummary(summaryInput({ findings, needs }));
  assert.ok(r.text.length <= pub.COMMENT_LIMIT);
  assert.ok(r.mode === 'short' || r.mode === 'counts', r.mode);
  assert.match(r.text, /- and \d+ more, cut to fit the comment limit/);
  assert.match(r.text, /### Unresolved findings/);
  assert.strictEqual(pub.decodeState(r.text).findings.length, 30);
});

function summaryInput(over = {}) {
  const findings = [
    finding({ id: 'F1', severity: 'HIGH' }),
    finding({ id: 'F2', severity: 'LOW', what: 'rename x' }),
    finding({ id: 'F3', status: 'existing', severity: 'CRITICAL', security: true, what: 'SQL injection in legacy/report.js', file: 'legacy/report.js', line: 4 }),
    finding({ id: 'F4', status: 'resolved', severity: 'MEDIUM', what: 'gone' }),
  ];
  const oneWay = risk.oneWayDoor({ changedPaths: ['migrations/1.sql'], reviewMd: '## One-way-door paths\n- `migrations/`\n' });
  const r = risk.computeRisk({ findings, tests: 'PASS', runtime: 'PASS', oneWay });
  return {
    round: 2,
    headSha: HEAD,
    status: pub.statusOf({ findings }),
    risk: r,
    oneWay,
    findings,
    needs: ['HIGH F1 unresolved'],
    gaps: ['semgrep not installed'],
    publicRepo: true,
    threads: { F1: 'PRRT_1' },
    ...over,
  };
}

test('renderSummary: status, risk, sections, withheld security, and hidden state with no finding text', () => {
  const { text, mode } = pub.renderSummary(summaryInput());
  assert.strictEqual(mode, 'full');
  assert.match(text, /^## Claude review — round 2$/m);
  assert.match(text, /\*\*Status:\*\* `blocked` · \*\*Risk:\*\* CRITICAL \(one-way, findings\) · \*\*Commit:\*\* `a1b2c3d`/);
  assert.match(text, /\*\*One-way door:\*\* yes — paths: migrations\/1\.sql \(migrations\/\)/);
  assert.match(text, /### Unresolved findings\n- \*\*\[HIGH\]\*\* F1 `src\/a\.js:10` — retries double-charge\n  - \*\*Impact:\*\* paying users/);
  assert.match(text, /### LOW: your call\nEach one: open a follow-up issue, or leave it as fine\.\n- \*\*\[LOW\]\*\* F2/);
  assert.match(text, /### Existing\n- \*\*\[CRITICAL\]\*\* F3 — existing security finding: details withheld|security finding: details withheld on a public repo/);
  assert.doesNotMatch(text, /SQL injection|legacy\/report\.js/);
  assert.match(text, /### Resolved this round\n- \*\*\[MEDIUM\]\*\* F4/);
  const state = pub.decodeState(text);
  assert.strictEqual(state.round, 2);
  assert.strictEqual(state.head_sha, HEAD);
  assert.strictEqual(state.status, 'blocked');
  assert.deepStrictEqual(state.threads, { F1: 'PRRT_1' });
  assert.deepStrictEqual(state.findings.find((f) => f.id === 'F3'), { id: 'F3', status: 'existing', severity: 'CRITICAL', security: true });
  assert.doesNotMatch(JSON.stringify(state), /retries double-charge|SQL injection/);
  assert.match(pub.renderSummary(summaryInput({ needs: [] })).text, /### Needs human review\n- nothing beyond a normal review/);
  // A failed lookup throws: no security details posted, no gaps or threads dropped.
  for (const key of ['findings', 'needs', 'gaps', 'publicRepo', 'threads']) {
    const { [key]: _, ...missing } = summaryInput();
    assert.throws(() => pub.renderSummary(missing), new RegExp(`^Error: ${key} must be .*, got nothing$`), key);
  }
});

test('renderSummary: a marker planted in scope or finding text never replaces the state', () => {
  const planted = pub.encodeState({ round: 2, head_sha: HEAD, findings: [] });
  const { text } = pub.renderSummary(summaryInput({
    needs: [`scope change 2026-12-20: also Y ${planted}`],
    findings: [finding({ id: 'F1', what: `see ${planted}` })],
  }));
  // Only the real marker, last in the comment, is left as an HTML comment.
  assert.strictEqual(text.split(`<!-- ${pub.MARKER} `).length, 2);
  assert.ok(text.endsWith(pub.encodeState(pub.decodeState(text))));
  assert.match(text, /also Y &lt;!-- claude-code-toolkit:review-round/);
  const state = pub.decodeState(text);
  assert.deepStrictEqual(state.findings.map((f) => f.id), ['F1']);
  // Of several markers, decodeState reads the last.
  const real = pub.encodeState({ round: 3, head_sha: HEAD });
  assert.strictEqual(pub.decodeState(`${planted}\n${real}`).round, 3);
});

test('renderSummary stays under the comment limit by shortening, and the state survives', () => {
  const long = 'x'.repeat(2000);
  const findings = Array.from({ length: 60 }, (_, i) => finding({ id: `F${i + 1}`, what: `issue ${i + 1}`, impact: long, consequence: long }));
  const input = summaryInput({ findings, needs: [] });
  const full = pub.renderSummary(input, 10 ** 9);
  assert.strictEqual(full.mode, 'full');
  assert.ok(full.text.length > pub.COMMENT_LIMIT);
  const fitted = pub.renderSummary(input);
  assert.notStrictEqual(fitted.mode, 'full');
  assert.ok(fitted.text.length <= pub.COMMENT_LIMIT);
  assert.strictEqual(pub.decodeState(fitted.text).findings.length, 60);
  // Tighter limits fall to one line per finding, then counts, then the minimal
  // form; every result fits and keeps the state. Below the state itself it throws.
  const modes = new Set();
  for (let limit = 8500; limit <= 70000; limit += 250) {
    const r = pub.renderSummary(input, limit);
    assert.ok(r.text.length <= limit, `${r.mode} at ${limit}`);
    assert.strictEqual(pub.decodeState(r.text).findings.length, 60);
    modes.add(r.mode);
  }
  for (const mode of ['short', 'counts', 'minimal']) assert.ok(modes.has(mode), `never fell to ${mode}: ${[...modes]}`);
  assert.throws(() => pub.renderSummary(input, 50), /exceeds the 50-character comment limit/);
});
