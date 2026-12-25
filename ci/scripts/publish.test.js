'use strict';

const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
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

const NO_DOOR = { one_way: false, flagged: false, sources: [], override: null };
// needsHumanReview's inputs with none of anything.
const needsInput = (over = {}) => ({ findings: [], accepted: new Map(), oneWay: NO_DOOR, gaps: [], changedPaths: [], scope: null, ignored: [], fixRounds: 0, publicRepo: true, ...over });

test('state round-trips through the hidden marker; a broken marker is an error', () => {
  const state = { round: 1, head_sha: HEAD, findings: [] };
  assert.deepStrictEqual(pub.decodeState(`text ${pub.encodeState(state)} more`), state);
  assert.strictEqual(pub.decodeState('no marker here'), null);
  assert.match(pub.decodeState(`<!-- ${pub.MARKER} !!! -->`).error, /malformed/);
  assert.strictEqual(pub.decodeState(`git grep ${pub.MARKER}`), null);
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

  // The App's session record may quote the marker's name: that is no round.
  for (const quote of [pub.MARKER, `'<!-- ${pub.MARKER}'`, pub.encodeState({ round: 9, head_sha: HEAD })]) {
    const record = roundComment({ round: 9 }, { body: `\`\`\`text\nran       Bash  git grep ${quote}\n\`\`\`` });
    const got = pub.readRounds([r1, record], { botLogin: BOT });
    assert.deepStrictEqual([got.errors, got.rounds.length], [[], 1], quote);
  }
  // A round whose own marker is broken still fails closed.
  const broken = roundComment({ round: 2 }, { body: `## Claude review\n\n<!-- ${pub.MARKER} !!! -->` });
  assert.match(pub.readRounds([r1, broken], { botLogin: BOT }).errors.join('\n'), /malformed/);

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
  assert.deepStrictEqual(pub.readRounds([], { botLogin: BOT }), { rounds: [], errors: [], ignored: [] });
});

test('isStale: only the PR head commit gets a round', () => {
  assert.strictEqual(pub.isStale(HEAD, HEAD.toUpperCase()), false);
  assert.strictEqual(pub.isStale('aaaaaaa', HEAD), true);
  assert.strictEqual(pub.isStale(undefined, HEAD), true);
});

test('nextRound counts fix rounds by commit, not by run, and never fails on the count', () => {
  assert.deepStrictEqual(pub.nextRound([], HEAD), { round: 1, kind: 'review', fix_rounds: 0 });
  const many = Array.from({ length: 6 }, (_, i) => ({ round: i + 1, head_sha: String(i).repeat(40) }));
  assert.deepStrictEqual(pub.nextRound(many, HEAD), { round: 7, kind: 're-review', fix_rounds: 6 });
  // Re-running the review of a commit is a new round, not a fix round.
  const rerun = [{ round: 1, head_sha: many[0].head_sha }, { round: 2, head_sha: HEAD }];
  assert.deepStrictEqual(pub.nextRound(rerun, HEAD.toUpperCase()), { round: 3, kind: 're-review', fix_rounds: 1 });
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
  assert.strictEqual(pub.stateOf({ round: 3, headSha: HEAD, findings: now, accepted: new Map(), status: 'blocked', oneWay: { keys: [] } }).findings.find((f) => f.id === 'F1').perf_regression, true);
  // F2 was resolved in round 2: it doesn't come back.
  assert.strictEqual(byId.F2, undefined);
  assert.strictEqual(byId.F4.severity, 'LOW');
  // An existing finding keeps its grade and marks too, reported again or left out, and leaves once resolved.
  const old = [{ round: 1, findings: [{ id: 'F1', status: 'existing', severity: 'CRITICAL', security: true, file: 'lib/legacy.js', line: 40 }] }];
  const kept = (now) => pub.applyFirstGrades(old, now).map((f) => [f.id, f.status, f.severity, f.security]);
  assert.deepStrictEqual(kept([]), [['F1', 'existing', 'CRITICAL', true]]);
  assert.deepStrictEqual(kept([finding({ status: 'existing', severity: 'LOW', security: false })]), [['F1', 'existing', 'CRITICAL', true]]);
  assert.deepStrictEqual(pub.applyFirstGrades([...old, { round: 2, findings: [{ id: 'F1', status: 'resolved', severity: 'CRITICAL' }] }], []), []);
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
  const snap2 = pub.snapshotScope({ body: withLog, issue: null });
  assert.deepStrictEqual(pub.scopeChanges(snap2, `${withLog}\n- 2026-12-20 second`, null).entries, [{ date: '2026-12-20', text: 'second' }]);

  const issueEdited = pub.scopeChanges(snap, body, { number: 7, body: 'Please do X and V' });
  assert.match(issueEdited.flags.join('\n'), /issue #7 was edited after round 1/);

  // Round 1 linked an issue: no issue now, or another one, is flagged.
  assert.match(pub.scopeChanges(snap, body, null).flags.join('\n'), /issue #7, linked on round 1, is no longer linked or can't be read; /);
  assert.match(pub.scopeChanges(snap, body, { number: 8, body: 'Please do X' }).flags.join('\n'), /issue #7, linked on round 1, is no longer the linked issue \(#8 is\)/);
  // With no linked issue on round 1, there is nothing to compare.
  assert.deepStrictEqual(pub.scopeChanges(snap2, withLog, null).flags, []);
  // An entry is cut and cleaned like any author text.
  const long = pub.scopeChanges(snap, `${body}\n## Scope changes\n- 2026-12-20 <b>${'y'.repeat(5000)}`, issue);
  assert.match(long.entries[0].text, /^&lt;b>y+…$/);
  assert.ok(long.entries[0].text.length < 510);
});

test("scope: the footer a cloud session keeps at the end of the body is no edit", () => {
  const footer = '\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_';
  const text = '## Summary\nDo X.\n\nCloses #7';
  const opened = pub.writeAuthorData(text, { runtime_verification: 'NOT RUN', runtime_ran: 'x' }).trimEnd();
  const updated = pub.writeAuthorData(text, { runtime_verification: 'PASS', runtime_ran: 'y' }).trimEnd();
  const log = '\n\n## Scope changes\n- 2026-12-25 also Y';
  const entries = [{ date: '2026-12-25', text: 'also Y' }];
  for (const first of [`${opened}${footer}`, opened]) {
    const snap = pub.snapshotScope({ body: first, issue: null });
    const now = (body) => pub.scopeChanges(snap, body, null);
    // The cloud moves the footer below what is appended, or adds a blank line above it.
    assert.deepStrictEqual(now(`${updated}${log}${footer}\n`), { intact: true, entries, flags: [] });
    assert.deepStrictEqual(now(`${updated}\n${footer}`), { intact: true, entries: [], flags: [] });
    // A session elsewhere appends below the footer.
    assert.deepStrictEqual(now(`${updated}${footer}${log}\n`), { intact: true, entries, flags: [] });
    // Then a cloud session edits the body again.
    assert.deepStrictEqual(now(`${updated}${footer}${log}${footer}`), { intact: true, entries, flags: [] });
    // Any other text there is still an edit.
    assert.match(now(`${updated}${footer} and also W`).flags.join('\n'), /outside a "## Scope changes" section/);
    assert.strictEqual(now(`${updated.replace('Do X.', 'Do W.')}${footer}`).intact, false);
  }
});

test('scope: a round 1 that hashed the cloud footer with the body still matches it', () => {
  const footer = '\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_';
  const text = '## Summary\nDo X.';
  const log = '\n\n## Scope changes\n- 2026-12-25 also Y';
  const entries = [{ date: '2026-12-25', text: 'also Y' }];
  // The cloud has put a blank line more above it.
  for (const more of ['', '\n', '\n\n']) {
    const old = `${text}${more}${footer}`;
    const snap = { body_sha256: crypto.createHash('sha256').update(old).digest('hex'), body_length: old.length, issue: null };
    assert.deepStrictEqual(pub.scopeChanges(snap, old, null), { intact: true, entries: [], flags: [] });
    assert.deepStrictEqual(pub.scopeChanges(snap, `${text}${log}${footer}`, null), { intact: true, entries, flags: [] });
    assert.deepStrictEqual(pub.scopeChanges(snap, `${old}${log}`, null), { intact: true, entries, flags: [] });
    assert.strictEqual(pub.scopeChanges(snap, old.replace('Do X.', 'Do W.'), null).intact, false);
  }
});

test('readAuthorData reads the hidden data pr-data.js writes, and says when it can\'t', () => {
  const marker = (text) => `text\n<!-- ${pub.PR_BODY_MARKER} ${Buffer.from(text).toString('base64')} -->`;
  const data = { one_way_door: true, runtime_verification: 'PASS', runtime_ran: 'x' };
  assert.deepStrictEqual(pub.readAuthorData(marker(JSON.stringify(data))), { data, error: null });
  assert.deepStrictEqual(pub.readAuthorData('nothing'), { data: {}, error: null });
  assert.deepStrictEqual(pub.readAuthorData(`documents the ${pub.PR_BODY_MARKER} marker`), { data: {}, error: null });
  // A marker that can't be read is not the same as none: it may have claimed a one-way door.
  for (const [body, why] of [
    [marker('[1]'), /not an object/],
    [marker('{bad'), /not valid JSON/],
    [marker('{"one_way_door":"yes"}'), /"one_way_door" is not true or false/],
    [marker('{"runtime_ran":["x"]}'), /"runtime_ran" is not text/],
    [`<!-- ${pub.PR_BODY_MARKER} !!! -->`, /the marker is malformed/],
    [`${marker('{}')}\n<!-- ${pub.PR_BODY_MARKER} also in scope: X -->`, /more than one marker/],
  ]) {
    const got = pub.readAuthorData(body);
    assert.deepStrictEqual(got.data, {});
    assert.match(got.error, why);
    assert.match(got.error, /any one-way-door claim in it is lost/);
  }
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
  assert.deepStrictEqual([...pub.diffLines(FILES, { addedOnly: true }).get('src/a.js')], [10, 11, 12]);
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
  // An unknown visibility never posts security details.
  for (const options of [undefined, {}, { publicRepo: 'private' }]) {
    assert.ok(!pub.planInline(findings, lines, {}, options).inline.some((c) => c.id === 'F5'));
  }
});

test('withhold: security details never shown on a public repo, nor for existing findings', () => {
  const sec = finding({ security: true, what: 'SQL built from input at src/a.js' });
  assert.deepStrictEqual(pub.withhold(sec, { publicRepo: true }), {
    id: 'F1', status: 'introduced', severity: 'MEDIUM', security: true, withheld: true, what: 'security finding: details withheld on a public repo',
  });
  assert.strictEqual(pub.withhold(sec, { publicRepo: false }), sec);
  assert.match(pub.withhold({ ...sec, status: 'existing' }, { publicRepo: false }).what, /existing security finding: details withheld/);
  assert.strictEqual(pub.withhold(finding(), { publicRepo: true }).withheld, undefined);
  // Anything but a plain false counts as public.
  assert.strictEqual(pub.withhold(sec, {}).withheld, true);
  assert.strictEqual(pub.isWithheld(sec), true);
  assert.strictEqual(pub.isWithheld(sec, { publicRepo: 'private' }), true);
});

test('threadsToResolve: only threads whose finding this round reports resolved', () => {
  const threads = { F1: 'PRRT_1', F2: 'PRRT_2', F3: 'PRRT_3' };
  const findings = [finding({ id: 'F1', status: 'resolved' }), finding({ id: 'F2', not_re_reported: true })];
  assert.deepStrictEqual(pub.threadsToResolve(threads, findings), [{ id: 'F1', thread: 'PRRT_1' }]);
});

test('statusOf: blocked on an unaccepted introduced CRITICAL/HIGH', () => {
  assert.strictEqual(pub.statusOf({ findings: [finding({ severity: 'HIGH' })] }), 'blocked');
  assert.strictEqual(pub.statusOf({ findings: [finding({ severity: 'HIGH' })], accepted: ['F1'] }), 'clean');
  assert.strictEqual(pub.statusOf({ findings: [finding({ severity: 'MEDIUM' }), finding({ id: 'F2', severity: 'CRITICAL', status: 'existing' })] }), 'clean');
  assert.strictEqual(pub.statusOf({ findings: [] }), 'clean');
  assert.ok(pub.STATUSES.includes(pub.statusOf({ findings: [] })));
  // A review that ran without its findings never reads clean.
  assert.throws(() => pub.statusOf({}));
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
    '3 harness files changed: `AGENTS.md`, `pkg/CLAUDE.md`, `.github/workflows/ci.yml`',
    'scope change 2026-12-20: also Y',
    'ignored /accept from @teammate: not a code owner',
  ]);
  assert.deepStrictEqual(pub.needsHumanReview(needsInput()), []);
});

test('needsHumanReview: a flood of ignored commands is one line per author and reason', () => {
  const flood = Array.from({ length: 3000 }, () => ({ author: 'stranger', command: '/accept', why: 'not a code owner' }));
  const items = pub.needsHumanReview(needsInput({
    findings: [finding()],
    ignored: [...flood, { author: 'teammate', command: '/two-way', why: 'not a code owner' }],
  }));
  assert.deepStrictEqual(items.filter((i) => i.startsWith('ignored')), [
    'ignored /accept from @stranger (3000 times): not a code owner',
    'ignored /two-way from @teammate: not a code owner',
  ]);
  assert.strictEqual(items[0], 'MEDIUM F1 unresolved');
});

test('needsHumanReview: harness files are one line, rules and workflows by name, the rest counted by folder', () => {
  const claude = Array.from({ length: 30 }, (_, i) => `.claude/skills/s${String(i).padStart(2, '0')}/SKILL.md`);
  const line = (changedPaths) => pub.needsHumanReview(needsInput({ changedPaths }));
  assert.deepStrictEqual(line([...claude, '.github/CODEOWNERS', 'ci/a.js', '.github/workflows/ci.yml', 'AGENTS.md', 'REVIEW.md', 'src/a.js']), [
    '35 harness files changed: `REVIEW.md`, `AGENTS.md`, `.github/workflows/ci.yml`, `.github/` (1 more), `ci/` (1), `.claude/` (30)',
  ]);
  assert.deepStrictEqual(line(['ci/a.js']), ['1 harness file changed: `ci/` (1)']);
  assert.deepStrictEqual(line(['src/a.js']), []);
  // A repo with many nested ones can't make the line too long to keep.
  const [many] = line(Array.from({ length: 50 }, (_, i) => `p${i}/AGENTS.md`));
  assert.match(many, /^50 harness files changed: `p0\/AGENTS\.md`, .*`p9\/AGENTS\.md`, 40 more like these$/);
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
  assert.match(r.text, /- 1 harness file changed: `REVIEW\.md`/);
  assert.match(r.text, /- and \d+ more, cut for length/);
});

test('renderSummary: a one-way door over many paths, or with long reasons, keeps the findings', () => {
  const changedPaths = Array.from({ length: 1000 }, (_, i) => `supabase/migrations/${String(i).padStart(4, '0')}_change.sql`);
  const oneWay = risk.oneWayDoor({
    changedPaths,
    reviewMd: `## One-way-door paths\n${changedPaths.map((p) => `- \`${p}\`\n`).join('')}`,
    reviewer: { one_way_door: true, one_way_reason: 'r'.repeat(5000) },
    author: { one_way_door: true, one_way_reason: 'a'.repeat(5000) },
  });
  const r = pub.renderSummary(summaryInput({ oneWay }));
  const section = r.text.slice(r.text.indexOf('### One-way door'), r.text.indexOf('### Needs human review'));
  assert.match(section, /^- reviewer: r+…$/m);
  assert.match(section, /^- author: a+…$/m);
  assert.match(section, /^- paths: `supabase\/migrations\/0000_change\.sql` matches `supabase\/migrations\/0000_change\.sql`$/m);
  assert.match(section, /^- and 9\d\d more, cut for length$/m);
  assert.ok(section.length < 2100, `the one-way-door section is ${section.length} characters`);
  assert.match(r.text, /### Unresolved findings\n- \*\*\[HIGH\]\*\* F1 .*\n  - \*\*Impact:/);
});

test('renderSummary: a long Needs human review list is cut in the shorter forms, never the findings', () => {
  const long = 'x'.repeat(2000);
  const findings = Array.from({ length: 30 }, (_, i) => finding({ id: `F${i + 1}`, impact: long, consequence: long }));
  const needs = Array.from({ length: 400 }, (_, i) => `scope change 2026-12-20: entry ${i} ${'z'.repeat(400)}`);
  const r = pub.renderSummary(summaryInput({ findings, needs }));
  assert.ok(r.text.length <= pub.COMMENT_LIMIT);
  assert.strictEqual(r.mode, 'short');
  assert.match(r.text, /- and \d+ more, cut for length/);
  // Every finding is still listed, the first ones in full.
  assert.match(r.text, /### Unresolved findings\n- \*\*\[MEDIUM\]\*\* F1 .*\n  - \*\*Impact:/);
  for (const f of findings) assert.match(r.text, new RegExp(`^- \\*\\*\\[MEDIUM\\]\\*\\* ${f.id} `, 'm'));
  assert.strictEqual(pub.decodeState(r.text).findings.length, 30);
});

test('renderSummary: nothing is shortened while everything fits', () => {
  // Most of the comment in one section, with the others empty or small.
  const findings = Array.from({ length: 10 }, (_, i) => finding({ id: `F${i + 1}`, severity: 'HIGH', impact: 'i'.repeat(1000), consequence: 'c'.repeat(1000), trigger: 't'.repeat(1000), fix: 'f'.repeat(1000), blast_radius: 'b'.repeat(1000) }));
  const r = pub.renderSummary(summaryInput({ findings }));
  assert.ok(r.text.length > 50000);
  assert.strictEqual(r.mode, 'full');
  assert.strictEqual(r.text.match(/\*\*Fix:\*\*/g).length, 10);
  const lists = pub.renderSummary(summaryInput({ gaps: Array(20).fill('g'.repeat(500)), needs: Array(60).fill('n'.repeat(500)) }));
  assert.strictEqual(lists.mode, 'full');
});

test('renderSummary: no section can push another out, whatever fills it', () => {
  const many = (n, text) => Array.from({ length: n }, (_, i) => `${text} ${i} ${'z'.repeat(400)}`);
  const quiet = pub.renderSummary(summaryInput());
  const loud = {
    needs: many(1000, 'need'),
    gaps: many(1000, 'gap'),
    findings: ['introduced', 'existing', 'resolved'].flatMap((status, s) =>
      Array.from({ length: 60 }, (_, i) => finding({ id: `F${s * 100 + i + 1}`, status, severity: i % 2 ? 'LOW' : 'HIGH', what: 'w'.repeat(1000) }))),
  };
  for (const [key, value] of Object.entries(loud)) {
    const r = pub.renderSummary(summaryInput({ [key]: value }));
    assert.ok(r.text.length <= pub.COMMENT_LIMIT, key);
    for (const title of ['One-way door', 'Needs human review', 'Unresolved findings', 'LOW: your call', 'Existing', 'Resolved this round', 'Gaps']) {
      assert.ok(quiet.text.includes(`### ${title}\n- `) || title === 'LOW: your call', title);
      assert.ok(r.text.includes(`### ${title}\n`), `${key} pushed out ${title}`);
    }
  }
  const all = pub.renderSummary(summaryInput(loud));
  assert.ok(all.text.length <= pub.COMMENT_LIMIT);
  // Findings left out are still named.
  assert.match(all.text, /- and \d+ more, cut for length: F\d+ \[HIGH\], F\d+/);
});

function summaryInput(over = {}) {
  const findings = [
    finding({ id: 'F1', severity: 'HIGH' }),
    finding({ id: 'F2', severity: 'LOW', what: 'rename x' }),
    finding({ id: 'F3', status: 'existing', severity: 'CRITICAL', security: true, what: 'SQL injection in legacy/report.js', file: 'legacy/report.js', line: 4 }),
    finding({ id: 'F4', status: 'resolved', severity: 'MEDIUM', what: 'gone' }),
  ];
  const oneWay = risk.oneWayDoor({ changedPaths: ['migrations/1.sql'], reviewMd: '## One-way-door paths\n- `migrations/`\n', reviewer: {}, author: {} });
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
    accepted: new Map(),
    publicRepo: true,
    threads: { F1: 'PRRT_1' },
    scope: null,
    runtime: { result: 'PASS', claims: ['the author says: the replay'] },
    ...over,
  };
}

test('renderSummary: status, risk, sections, withheld security, and hidden state with no finding text', () => {
  const { text, mode } = pub.renderSummary(summaryInput());
  assert.strictEqual(mode, 'full');
  assert.match(text, /^## Claude review — round 2$/m);
  assert.match(text, /\*\*Status:\*\* `blocked` · \*\*Risk:\*\* CRITICAL \(one-way, findings\) · \*\*Commit:\*\* `a1b2c3d`/);
  assert.match(text, /\*\*One-way door:\*\* yes\n/);
  assert.match(text, /### One-way door\n- paths: `migrations\/1\.sql` matches `migrations\/`\n/);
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
});

test('renderSummary: a marker planted in scope or finding text never replaces the state', () => {
  const planted = pub.encodeState({ round: 2, head_sha: HEAD, findings: [] });
  const { text } = pub.renderSummary(summaryInput({
    needs: [`scope change 2026-12-20: also Y ${planted}`],
    findings: [finding({ id: 'F1', what: `see ${planted}` })],
  }));
  // Only the real marker, last in the comment, is state.
  assert.ok(text.endsWith(pub.encodeState(pub.decodeState(text))));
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
  // Tighter limits shorten the sections, then fall to the minimal form; every
  // result fits and keeps the state. Below the state itself it throws.
  const modes = new Set();
  for (let limit = 8750; limit <= 70000; limit += 250) {
    const r = pub.renderSummary(input, limit);
    assert.ok(r.text.length <= limit, `${r.mode} at ${limit}`);
    assert.strictEqual(pub.decodeState(r.text).findings.length, 60);
    modes.add(r.mode);
  }
  for (const mode of ['short', 'minimal']) assert.ok(modes.has(mode), `never fell to ${mode}: ${[...modes]}`);
  assert.throws(() => pub.renderSummary(input, 50), /exceeds the 50-character comment limit/);
});
