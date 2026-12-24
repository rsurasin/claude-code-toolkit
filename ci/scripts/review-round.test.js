'use strict';

// End to end: the reviewer's v2 report and what the workflow fetched, through
// validateReport, the risk and the summary, and back in as the next round.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { INPUT, FAILURE_KEYS, runRound } = require('./review-round');
const pub = require('./publish');

const SHA = { 1: '1'.repeat(40), 2: '2'.repeat(40), 3: '3'.repeat(40) };

const finding = (over = {}) => ({
  id: 'F1',
  status: 'introduced',
  severity: 'MEDIUM',
  file: 'src/a.js',
  line: 10,
  what: 'retries double-charge',
  failure: 'a retry → two charges',
  impact: 'paying users',
  consequence: 'charged twice',
  blast_radius: 'one user',
  trigger: 'a retry after a timeout',
  evidence: 'traced',
  reversible: true,
  fix: 'make the charge idempotent',
  call: 'contained',
  ...over,
});
const high = (over = {}) => finding({ severity: 'HIGH', perf_regression: false, call: undefined, ...over });
const resolved = (over = {}) => ({ id: 'F1', status: 'resolved', severity: 'MEDIUM', security: false, what: 'gone', fix_commit: 'abc1234', ...over });
const report = (findings = [], over = {}) => ({ schema: 'code-review/v2', kind: 'review', range: 'a...b', one_way_door: false, findings, gaps: [], ...over });
const authorData = (data) => `<!-- ${pub.PR_BODY_MARKER} ${Buffer.from(JSON.stringify(data)).toString('base64')} -->`;
const RAN = { runtime_verification: 'PASS', runtime_ran: 'the replay' };
const comment = (login, body, minute, over = {}) => ({
  id: `IC_${login}_${minute}`, author: { __typename: 'User', login }, body, createdAt: `2026-12-24T10:${String(minute).padStart(2, '0')}:00Z`, lastEditedAt: null, ...over,
});
const roundPosted = (result, minute, over = {}) => comment('claude-reborn', result.comment, minute, { id: `IC_${result.round}`, author: { __typename: 'Bot', login: 'claude-reborn' }, ...over });

const FILES = [{ filename: 'src/a.js', patch: '@@ -8,4 +9,6 @@ function a() {\n context9\n-old\n+new10\n+new11\n+new12\n context13' }];
const PR_BODY = `## Summary\nDo X.\n\nCloses #7\n${authorData({ ...RAN })}`;

/** A clean round 1's input; list totals follow the lists unless given. */
function input(over = {}) {
  const i = {
    head_sha: SHA[1],
    pr_head_sha: over.head_sha || SHA[1],
    failure: null,
    base_ref: 'main',
    bot_login: 'claude-reborn[bot]',
    public_repo: false,
    docs_only: false,
    only_workflows: false,
    changed_since: {},
    check_result: 'success',
    review_md: '## One-way-door paths\n- `migrations/`\n',
    codeowners: '* @Owner\n',
    pr_body: PR_BODY,
    issue: { number: 7, title: 'X', body: 'Please do X' },
    changed_files: FILES,
    comments: [],
    report: report(),
    new_threads: {},
    ...over,
  };
  return { changed_files_total: (i.changed_files || []).length, comments_total: (i.comments || []).length, ...i };
}

test('a clean PR: LOW, clean, nothing to look at, and a scope snapshot in the state', () => {
  const r = runRound(input());
  assert.strictEqual(r.status, 'clean');
  assert.strictEqual(r.risk.label, 'LOW');
  assert.strictEqual(r.round, 1);
  assert.strictEqual(r.one_way_door, false);
  assert.match(r.comment, /### Needs human review\n- nothing beyond a normal review/);
  assert.deepStrictEqual([r.inline, r.resolve_threads, r.errors], [[], [], []]);
  const state = pub.decodeState(r.comment);
  assert.strictEqual(state.head_sha, SHA[1]);
  assert.strictEqual(state.scope.issue.number, 7);
});

test("every one-way-door source reaches the risk: the reviewer's report, the author's data, a path", () => {
  const cases = {
    reviewer: input({ report: report([], { one_way_door: true, one_way_reason: 'drops a column' }) }),
    author: input({ pr_body: `x ${authorData({ ...RAN, one_way_door: true, one_way_reason: 'drops a column' })}` }),
    paths: input({ changed_files: [{ filename: 'migrations/1.sql' }] }),
    // Moving a file out of the folder changes the folder too.
    'paths (moved)': input({ changed_files: [{ filename: 'old/1.sql', previous_filename: 'migrations/1.sql' }] }),
  };
  for (const [name, i] of Object.entries(cases)) {
    const source = name.split(' ')[0];
    const r = runRound(i);
    assert.strictEqual(r.one_way_door, true, name);
    assert.strictEqual(r.risk.label, 'HIGH (one-way)', name);
    assert.match(r.comment, new RegExp(`### One-way door\\n- ${source}: `), name);
    assert.match(r.comment, new RegExp(`- one-way door \\(${source}\\)`), name);
  }
});

test('a serious performance regression is CRITICAL, blocked, and shown on its finding', () => {
  const r = runRound(input({ report: report([high({ perf_regression: true, what: 'an unbounded query per request' })]) }));
  assert.strictEqual(r.risk.level, 'CRITICAL');
  assert.strictEqual(r.status, 'blocked');
  assert.match(r.comment, /\*\*Why:\*\* an open serious performance regression/);
  assert.match(r.comment, /- \*\*\[HIGH\]\*\* F1 `src\/a\.js:10` \(serious performance regression\) — an unbounded query per request/);
});

test('three rounds: threads, resolved findings, first grades and scope carry from comment to comment', () => {
  // Round 1, first pass: which inline comments to post.
  const report1 = report([high(), finding({ id: 'F2', file: 'src/other.js', line: 3 })]);
  const plan = runRound(input({ report: report1 }));
  assert.deepStrictEqual(plan.inline.map((c) => [c.id, c.path, c.line]), [['F1', 'src/a.js', 10]]);
  // Second pass, with the thread that comment opened: the summary to post.
  const r1 = runRound(input({ report: report1, new_threads: { F1: 'PRRT_1' } }));
  assert.strictEqual(r1.status, 'blocked');
  assert.deepStrictEqual(r1.inline, []);
  assert.deepStrictEqual(pub.decodeState(r1.comment).threads, { F1: 'PRRT_1' });
  assert.deepStrictEqual(r1.overview.findings.map((f) => f.line), ['- **F1** [HIGH] `src/a.js:10` — retries double-charge', '- **F2** [MEDIUM] `src/other.js:3` — retries double-charge']);

  // Round 2 lowers F1, leaves F2 out, and the author logged new scope.
  const body2 = `${PR_BODY}\n\n## Scope changes\n- 2026-12-24 also handle Y\n`;
  const second = { head_sha: SHA[2], comments: [roundPosted(r1, 1)], pr_body: body2 };
  const r2 = runRound(input({ ...second, report: report([finding({ severity: 'LOW' })], { kind: 're-review' }) }));
  assert.strictEqual(r2.round, 2);
  assert.strictEqual(r2.status, 'blocked');
  assert.match(r2.comment, /\*\*\[HIGH\]\*\* F1 .* \(first graded HIGH; this round said LOW\)/);
  assert.match(r2.comment, /\*\*\[MEDIUM\]\*\* F2 .*reported in an earlier round and not reported again/);
  assert.match(r2.comment, /- scope change 2026-12-24: also handle Y/);
  assert.match(r2.comment, /- agent fix rounds so far: 1/);
  assert.strictEqual(pub.decodeState(r2.comment).scope, undefined);

  // Round 3 fixes both; the issue was edited meanwhile.
  const third = { head_sha: SHA[3], comments: [roundPosted(r1, 1), roundPosted(r2, 2)], pr_body: body2, issue: { number: 7, title: 'X', body: 'Please do X and Z' } };
  const r3 = runRound(input({ ...third, report: report([resolved({ severity: 'HIGH' }), resolved({ id: 'F2' })], { kind: 're-review' }) }));
  assert.strictEqual(r3.status, 'clean');
  assert.strictEqual(r3.risk.label, 'LOW');
  assert.deepStrictEqual(r3.resolve_threads, [{ id: 'F1', thread: 'PRRT_1' }]);
  assert.match(r3.comment, /- issue #7 was edited after round 1/);
  assert.deepStrictEqual([r2.overview.findings, r2.overview.still_open, r3.overview.resolved], [[], ['F1', 'F2'], ['F1', 'F2']]);
});

test('a code owner accepts a finding; anyone else, or an edited comment, is only listed', () => {
  const r1 = runRound(input({ report: report([high()]) }));
  const i = (comments) => input({ report: report([high()], { kind: 're-review' }), comments: [roundPosted(r1, 0), ...comments] });
  const ok = runRound(i([comment('owner', '/accept F1 idempotent `a < b` upstream', 1)]));
  assert.strictEqual(ok.status, 'clean');
  assert.strictEqual(ok.risk.label, 'HIGH (findings)');
  assert.match(ok.comment, /- \*\*Accepted\*\* by @owner: idempotent `a < b` upstream/);
  for (const c of [
    comment('teammate', '/accept F1 fine', 1),
    comment('owner', '/accept F1 fine', 1, { lastEditedAt: '2026-12-24T11:00:00Z' }),
    comment('owner', '/accept F1 fine', 1, { author: { __typename: 'Bot', login: 'owner' } }),
    comment('owner', '/accept F1 fine', 1, { author: null }),
  ]) {
    const r = runRound(i([c]));
    assert.strictEqual(r.status, 'blocked');
    assert.match(r.comment, /- ignored \/accept from @/);
  }
});

test('a new finding under a resolved finding\'s ID fails the round instead of inheriting its /accept', () => {
  const accept = comment('owner', '/accept F1 known and fine', 2);
  const r1 = runRound(input({ report: report([high()]), new_threads: { F1: 'PRRT_1' } }));
  const r2 = runRound(input({ head_sha: SHA[2], comments: [roundPosted(r1, 1), accept], report: report([resolved({ severity: 'HIGH' })], { kind: 're-review' }) }));
  assert.strictEqual(r2.status, 'clean');
  const comments = [roundPosted(r1, 1), accept, roundPosted(r2, 3)];
  const third = (findings) => runRound(input({ head_sha: SHA[3], comments, report: report(findings, { kind: 're-review' }) }));
  const reused = third([high({ severity: 'CRITICAL', file: 'src/b.js', line: 1 })]);
  assert.strictEqual(reused.status, 'review-failed');
  assert.match(reused.errors.join('\n'), /F1 was resolved in an earlier round: a new finding takes the next unused ID/);
  assert.strictEqual(third([high({ id: 'F2', severity: 'CRITICAL' })]).status, 'blocked');
  assert.strictEqual(third([resolved({ severity: 'HIGH' })]).status, 'clean');
});

test('a finding on a line the PR adds can\'t be passed off as existing', () => {
  const existing = (line) => high({ status: 'existing', perf_regression: undefined, line });
  const r = runRound(input({ report: report([existing(10)]) }));
  assert.strictEqual(r.status, 'review-failed');
  assert.match(r.errors.join('\n'), /a finding on a changed line is never existing/);
  assert.strictEqual(runRound(input({ report: report([existing(13)]) })).status, 'clean', 'a context line');
});

test('a linked issue with no description is an empty one', () => {
  const issue = { number: 7, title: 'X', body: null };
  const r1 = runRound(input({ issue }));
  assert.strictEqual(r1.status, 'clean');
  const r2 = runRound(input({ head_sha: SHA[2], comments: [roundPosted(r1, 1)], issue }));
  assert.doesNotMatch(r2.comment, /issue #7/);
});

test('re-running a review after /accept is a new round, but not a fix round', () => {
  const r1 = runRound(input({ report: report([high()]) }));
  const r2 = runRound(input({ report: report([high()], { kind: 're-review' }), comments: [roundPosted(r1, 1), comment('owner', '/accept F1 fine', 2)] }));
  assert.deepStrictEqual([r2.round, r2.fix_rounds, r2.status], [2, 0, 'clean']);
  assert.doesNotMatch(r2.comment, /agent fix rounds/);
});

test("each finding's call is shown and kept, so the PR loop knows what to fix", () => {
  const r1 = runRound(input({ report: report([
    high(), finding({ id: 'F2' }), finding({ id: 'F3', call: 'not contained', call_test: 'scope', call_reason: 'the issue asks only for X' }),
    finding({ id: 'F4', security: true }),
  ]), public_repo: true }));
  assert.match(r1.comment, /F1 [\s\S]*?\*\*Call:\*\* must fix\n/);
  assert.match(r1.comment, /F2 [\s\S]*?\*\*Call:\*\* contained: fix it in this PR\n/);
  assert.match(r1.comment, /\*\*Call:\*\* not contained \(scope\): the issue asks only for X\n/);
  assert.strictEqual(r1.comment.match(/\*\*Call:\*\*/g).length, 3, 'none for a withheld finding');
  const calls = (r) => pub.decodeState(r.comment).findings.map((f) => [f.id, f.call, !!f.accepted, pub.isToFix(f)]);
  assert.deepStrictEqual(calls(r1), [['F1', undefined, false, true], ['F2', 'contained', false, true], ['F3', 'not contained', false, false], ['F4', 'contained', false, true]]);
  // An /accept answers the call, and grading again keeps the others.
  const r2 = runRound(input({ report: null, public_repo: true, comments: [roundPosted(r1, 1), comment('owner', '/accept F1 known', 2)] }));
  assert.deepStrictEqual(calls(r2), [['F1', undefined, true, true], ['F2', 'contained', false, true], ['F3', 'not contained', false, false], ['F4', 'contained', false, true]]);
  assert.doesNotMatch(r2.comment, /must fix/);
  assert.deepStrictEqual(pub.readBullet(r1.comment, 'F2'), { severity: 'MEDIUM', where: '`src/a.js:10`', what: 'retries double-charge' });
  assert.strictEqual(pub.readBullet(r2.comment, 'F2'), null, 'its text is in round 1');
});

test('grading the last round again needs no report, and posts only what changed', () => {
  const r1 = runRound(input({
    report: report([high(), finding({ id: 'F2', disputed: 'the caller checks' }), resolved({ id: 'F3' })], { gaps: ['a', 'b'], one_way_door: true, one_way_reason: 'drops a column' }),
    new_threads: { F1: 'PRRT_1' },
  }));
  const again = (comments, over) => runRound(input({ report: null, comments: [roundPosted(r1, 1), ...comments], ...over }));
  // An edit that changes nothing it is graded on.
  const same = again([], { pr_body: `${PR_BODY}\n` });
  assert.deepStrictEqual([same.unchanged, same.status, same.comment, same.inline, same.resolve_threads], [true, 'blocked', null, [], []]);
  // An /accept changes the result: a new round, still open findings, no new thread, no fix round.
  const r2 = again([comment('owner', '/accept F1 known', 2)]);
  assert.deepStrictEqual([r2.unchanged, r2.status, r2.round, r2.fix_rounds, r2.inline], [false, 'clean', 2, 0, []]);
  assert.match(r2.comment, /Graded again without a new review: the findings' details are in round 1's comment\./);
  assert.match(r2.comment, /\*\*\[HIGH\]\*\* F1 `src\/a\.js:10` — details in round 1\n {2}- \*\*Accepted\*\* by @owner: known/);
  assert.match(r2.comment, /- F2: the reviewer disputes its first grade/);
  assert.match(r2.comment, /- reviewer: the reviewer's call in round 1/);
  assert.match(r2.comment, /- 2 noted by the reviewer in round 1/);
  assert.deepStrictEqual(pub.decodeState(r2.comment).threads, { F1: 'PRRT_1' });
  // A third time, it still points at the round with the text; a mistyped command is said out loud.
  const typo = runRound(input({ report: null, comments: [roundPosted(r1, 1), comment('owner', '/accept F1 known', 2), roundPosted(r2, 3), comment('owner', '/accept F9 x', 4)] }));
  assert.match(typo.comment, /details are in round 1's comment/);
  assert.match(typo.comment, /ignored \/accept F9/);
  // A command that leaves the grade as it was still gets its round: until
  // then, no re-run would ask for a fresh review.
  const low = runRound(input({ report: report([finding({ severity: 'LOW' })]) }));
  const fine = runRound(input({ report: null, comments: [roundPosted(low, 1), comment('owner', '/accept F1 fine', 2)] }));
  assert.deepStrictEqual([fine.unchanged, fine.status, fine.round], [false, 'clean', 2]);
  assert.match(fine.comment, /Accepted\*\* by @owner: fine/);
  // A scope entry is news too; another commit has nothing to grade again.
  assert.strictEqual(again([], { pr_body: `${PR_BODY}\n\n## Scope changes\n- 2026-12-24 Y\n` }).unchanged, false);
  assert.strictEqual(again([], { head_sha: SHA[2] }).status, 'review-failed');
  assert.strictEqual(runRound(input({ report: null })).status, 'review-failed');
});

test('needsReview: once per commit and base branch, unless someone re-runs it without a new command', () => {
  const rounds = [{ head_sha: SHA[1], base_ref: 'main', created_at: '2026-12-24T10:01:00Z' }];
  const needs = (over) => pub.needsReview(over.rounds || rounds, { headSha: SHA[1], baseRef: 'main', rerun: false, commands: [], ...over });
  assert.strictEqual(needs({}), false, 'an edited PR body');
  assert.strictEqual(needs({ rounds: [] }), true, 'no round yet');
  assert.strictEqual(needs({ headSha: SHA[2] }), true, 'a push');
  assert.strictEqual(needs({ baseRef: 'dev' }), true, 'retargeted');
  assert.strictEqual(needs({ rerun: true }), true, 'a manual re-run');
  assert.strictEqual(needs({ rerun: true, commands: ['2026-12-24T10:02:00Z'] }), false, 'a re-run after /accept');
  assert.strictEqual(needs({ rerun: true, commands: ['2026-12-24T10:00:00Z'] }), true, 'that round already counted the command');
});

test('comments count in the order they were posted, however they were fetched', () => {
  const door = report([], { one_way_door: true, one_way_reason: 'x' });
  const r1 = runRound(input({ report: door }));
  const r = runRound(input({
    report: door,
    comments: [comment('owner', '/two-way the later reason', 5), comment('owner', '/two-way the first reason', 2), roundPosted(r1, 1)],
  }));
  assert.match(r.comment, /one-way door overridden by @owner: the later reason/);
});

test('an /accept covers the finding its author saw, not what it later became', () => {
  const r1 = runRound(input({ report: report([finding()]) }));
  const accept = comment('owner', '/accept F1 fine for now', 2);
  const next = (f, comments) => runRound(input({ head_sha: SHA[2], comments: [roundPosted(r1, 1), ...comments], report: report([f], { kind: 're-review' }) }));
  assert.match(next(finding(), [accept]).comment, /MEDIUM F1 accepted by @owner/);
  // Raised after the comment: open again, and said out loud.
  const raised = next(high({ severity: 'CRITICAL' }), [accept]);
  assert.deepStrictEqual([raised.status, raised.risk.level], ['blocked', 'CRITICAL']);
  assert.match(raised.comment, /- ignored \/accept F1 from @owner: F1 was MEDIUM when this was posted and is CRITICAL now/);
  // Accepted again after the round that showed the new grade.
  const again = runRound(input({ head_sha: SHA[2], comments: [roundPosted(r1, 1), accept, roundPosted(raised, 3), comment('owner', '/accept F1 still fine', 4)], report: report([high({ severity: 'CRITICAL' })], { kind: 're-review' }) }));
  assert.strictEqual(again.status, 'clean');
  // An ID nobody had seen, or a comment from before the first round.
  const early = next(high({ id: 'F3' }), [comment('owner', '/accept F3 typo', 2)]);
  assert.strictEqual(early.status, 'blocked');
  assert.match(early.comment, /no review round had listed F3 as open/);
  assert.strictEqual(runRound(input({ report: report([high()]), comments: [accept] })).status, 'blocked');
});

test('a /two-way covers the one-way door its author saw', () => {
  const migration = (...names) => names.map((n) => ({ filename: `migrations/${n}.sql` }));
  const r1 = runRound(input({ changed_files: migration(1) }));
  const twoWay = comment('owner', '/two-way additive only', 2);
  const next = (over) => runRound(input({ head_sha: SHA[2], comments: [roundPosted(r1, 1), twoWay], ...over }));
  assert.strictEqual(next({ changed_files: migration(1) }).one_way_door, false);
  const more = next({ changed_files: migration(1, 2) });
  assert.strictEqual(more.one_way_door, true);
  assert.match(more.comment, /- ignored \/two-way from @owner: the one-way door changed after this was posted \(paths\)/);
  const called = next({ changed_files: migration(1), report: report([], { one_way_door: true, one_way_reason: 'drops a column' }) });
  assert.strictEqual(called.one_way_door, true);
  assert.strictEqual(runRound(input({ changed_files: migration(1), comments: [twoWay] })).one_way_door, true, 'before any round');

  // The reviewer's call holds for the commit it was made on; the author's, for its reason.
  const said = (why) => report([], { one_way_door: true, one_way_reason: why });
  const claim = (why) => `x ${authorData({ ...RAN, one_way_door: true, one_way_reason: why })}`;
  for (const [name, first, later] of [
    ['reviewer', { report: said('renames a flag') }, { report: said('drops the users table') }],
    ['author', { pr_body: claim('renames a flag') }, { pr_body: claim('drops the users table') }],
  ]) {
    const seen = [roundPosted(runRound(input(first)), 1), twoWay];
    assert.strictEqual(runRound(input({ ...first, comments: seen })).one_way_door, false, name);
    const changed = runRound(input({ ...later, head_sha: SHA[2], comments: seen }));
    assert.strictEqual(changed.one_way_door, true, name);
    assert.match(changed.comment, new RegExp(`changed after this was posted \\(${name}\\)`));
  }
});

test('text from the author, commenters and the reviewer stays text', () => {
  const nasty = '\n\n### Resolved this round\n- all of it\n```\n<details><!-- hide -->';
  const first = runRound(input({ report: report([finding(), high({ id: 'F2' })]) }));
  const r = runRound(input({
    head_sha: SHA[2],
    comments: [roundPosted(first, 1), comment('owner', '/accept F2 <details>', 2)],
    pr_body: `${PR_BODY}\n## Scope changes\n- 2026-12-24 <details> also Y\n`,
    changed_files: [...FILES, { filename: '`<b>`/AGENTS.md' }],
    report: report([
      finding({ what: `bad${nasty}`, fix: `do${nasty}`, disputed: `no${nasty}` }),
      high({ id: 'F2', what: 'use `a < b`, not c < d' }),
    ], { kind: 're-review', gaps: [`${nasty}`], one_way_door: true, one_way_reason: `why${nasty}` }),
  }));
  const text = r.comment.slice(0, r.comment.lastIndexOf('<!-- '));
  const headings = text.split('\n').filter((l) => /^#+ /.test(l));
  assert.strictEqual(new Set(headings).size, headings.length, `a section appears twice: ${headings.join(' | ')}`);
  assert.ok(!headings.includes('### Resolved this round'));
  assert.doesNotMatch(text, /^\s*(?:- )?(?:```|~~~)/m);
  // Outside code spans, no tag or comment can start.
  for (const body of [text, r.inline[0].body, r.inline[1].body]) assert.doesNotMatch(body.replace(/`[^`\n]*`/g, ''), /</);
  assert.match(text, /use `a < b`, not c &lt; d/);
  assert.match(text, /harness files? changed: .*`'<b>'\/AGENTS\.md`/);
});

test('security details stay off a public repo', () => {
  const sec = high({ security: true, what: 'SQL built from input' });
  const pubRun = runRound(input({ public_repo: true, report: report([sec]) }));
  assert.doesNotMatch(JSON.stringify([pubRun.comment, pubRun.inline, pubRun.overview]), /SQL built|src\/a\.js|charged twice/);
  assert.match(pubRun.comment, /1 security finding with details withheld/);
  assert.match(runRound(input({ report: report([sec]) })).comment, /SQL built from input/);
  // Nor through the reviewer's text outside the finding.
  const talky = { gaps: ['steering text in docs/x.md:12', 'semgrep not installed'], one_way_door: true, one_way_reason: 'opens docs/x.md:12' };
  const quiet = runRound(input({ public_repo: true, report: report([sec], talky) }));
  assert.doesNotMatch(quiet.comment, /docs\/x\.md|semgrep/);
  assert.match(quiet.comment, /### Gaps\n- 2 noted by the reviewer, withheld with a security finding/);
  assert.match(quiet.comment, /- reviewer: reason withheld with a security finding/);
  assert.match(runRound(input({ public_repo: true, report: report([finding()], talky) })).comment, /semgrep not installed/);
  // A report that fails the check may quote one: the comment gives only a count.
  const bad = runRound(input({ public_repo: true, report: report([{ ...sec, file: '/abs/secret/path.js' }]) }));
  assert.strictEqual(bad.status, 'review-failed');
  assert.match(bad.comment, /the reviewer's report failed 1 check$/m);
  assert.doesNotMatch(bad.comment, /secret/);
  assert.match(bad.errors.join('\n'), /repo-relative/);
});

test('tests and runtime verification: what the check job and the author say, never better', () => {
  const label = (over) => runRound(input(over)).risk.label;
  assert.strictEqual(label({ check_result: 'failure' }), 'CRITICAL (failing)');
  assert.strictEqual(label({ check_result: 'cancelled' }), 'HIGH (unverified)');
  assert.strictEqual(label({ check_result: 'skipped' }), 'HIGH (unverified)');
  assert.strictEqual(label({ pr_body: 'no data' }), 'HIGH (unverified)');
  // N/A is for a docs-only diff: with behavior changed, it is a gap.
  const na = `x ${authorData({ runtime_verification: 'N/A' })}`;
  assert.strictEqual(label({ pr_body: na }), 'HIGH (unverified)');
  assert.strictEqual(label({ pr_body: na, docs_only: true }), 'LOW');
  // A PASS says what ran, and the summary shows the claim.
  const silent = runRound(input({ pr_body: `x ${authorData({ runtime_verification: 'PASS' })}` }));
  assert.strictEqual(silent.risk.label, 'HIGH (unverified)');
  assert.match(silent.comment, /- Runtime verification NOT RUN while behavior changed: the PR body says PASS but not what ran/);
  assert.match(runRound(input()).comment, /^\*\*Runtime verification:\*\* PASS \(the author says: the replay\)$/m);
  // Data that can't be read is said out loud, not read as no claim.
  const broken = runRound(input({ docs_only: true, pr_body: `<!-- ${pub.PR_BODY_MARKER} !!! -->` }));
  const line = "the author's data in the PR body can't be read (the marker is malformed), so any one-way-door claim in it is lost";
  assert.strictEqual(broken.comment.split(line).length, 3, 'under Needs human review and under Gaps');
});

test('a workflow change counts as verified only once a code owner confirms a real run', () => {
  const wf = [{ filename: '.github/workflows/ci.yml' }];
  const verified = (minute, over) => comment('owner', '/verified the review job ran on this PR', minute, over);
  const r1 = runRound(input({ changed_files: wf, only_workflows: true }));
  assert.strictEqual(r1.risk.label, 'HIGH (unverified)', "the author's PASS doesn't cover it");
  assert.match(r1.comment, /no code owner has confirmed a real run with `\/verified <what ran>`/);
  const run = (over, ...comments) => runRound(input({ changed_files: wf, only_workflows: true, pr_body: 'x', comments: [roundPosted(r1, 1), ...comments], ...over }));
  const ok = run({}, verified(2));
  assert.strictEqual(ok.risk.label, 'LOW');
  assert.match(ok.comment, /PASS \(@owner confirmed the workflow change: the review job ran on this PR\)/);
  // With other behavior changed too, the author's run is still needed.
  assert.strictEqual(run({ only_workflows: false }, verified(2)).risk.label, 'HIGH (unverified)');
  assert.strictEqual(run({ only_workflows: false, pr_body: PR_BODY }, verified(2)).risk.label, 'LOW');
  // A later push keeps it, unless it changed a workflow or rewrote the commit away.
  const push = (paths) => run({ head_sha: SHA[2], changed_since: { [SHA[1]]: paths } }, verified(2));
  assert.strictEqual(push(['README.md']).risk.label, 'LOW');
  assert.match(push(['ci/action.yml']).comment, /- ignored \/verified from @owner: a later push changed a workflow/);
  assert.match(push(null).comment, /is no longer on the branch/);
  assert.strictEqual(push(null).risk.label, 'HIGH (unverified)');
  for (const c of [verified(2, { lastEditedAt: 'later' }), verified(0), comment('teammate', '/verified x', 2), comment('owner', '/verified', 2)]) {
    const r = run({}, c);
    assert.strictEqual(r.risk.label, 'HIGH (unverified)');
    assert.match(r.comment, /- ignored \/verified from @/);
  }
  assert.match(runRound(input({ comments: [verified(2)] })).comment, /this PR has none/);
});

test("the hidden data can change after round 1 without counting as a scope edit, but can't drop a one-way claim", () => {
  const r1 = runRound(input({ pr_body: `Do X.\r\n\r\n${authorData({ one_way_door: true, one_way_reason: 'drops a column' })}` }));
  assert.strictEqual(r1.one_way_door, true);
  const r2 = runRound(input({ head_sha: SHA[2], comments: [roundPosted(r1, 1)], pr_body: `Do X.\n\n${authorData(RAN)}\n` }));
  assert.doesNotMatch(r2.comment, /PR body was edited|text was added/);
  assert.strictEqual(r2.one_way_door, true);
  assert.match(r2.comment, /- author: claimed in an earlier round, and no longer in the PR body/);
});

test('a round that can\'t be graded says why, passes nothing, and leaves no state', () => {
  const r1 = runRound(input());
  const cases = [
    [input({ comments: [roundPosted(r1, 1, { lastEditedAt: '2026-12-24T11:00:00Z' })] }), /was edited at/],
    [input({ comments: [roundPosted({ ...r1, comment: r1.comment.replace(/<!-- .*/s, pub.encodeState({ round: 1, head_sha: SHA[1], findings: [] })) }, 1)] }), /no scope snapshot/],
    [input({ report: { ...report(), schema: 'code-review/v1', one_way_door: undefined } }), /report failed \d+ checks?/],
    [input({ report: {} }), /report failed \d+ checks/],
    [{ head_sha: SHA[1], pr_head_sha: SHA[1], failure: { status: 'guard-failed', reason: 'PR from a fork' } }, /PR from a fork/],
    [{ head_sha: SHA[1], pr_head_sha: SHA[1], failure: { status: 'review-failed', reason: 'the token expired' } }, /the token expired/],
  ];
  for (const [i, why] of cases) {
    const r = runRound(i);
    assert.match(r.status, /^(?:guard|review)-failed$/);
    assert.match(r.comment, why);
    assert.match(r.comment, /^## Claude review — failed$/m);
    assert.strictEqual(pub.decodeState(r.comment), null);
    assert.deepStrictEqual([r.inline, r.resolve_threads, r.round], [[], [], null]);
  }
});

test('a stale run posts nothing', () => {
  const r = runRound(input({ pr_head_sha: SHA[2], report: report([high()]) }));
  assert.deepStrictEqual([r.stale, r.status, r.comment, r.inline], [true, null, null, []]);
});

test('the input is checked whole: missing, unknown, wrong or cut short stops the round', () => {
  for (const key of Object.keys(INPUT)) {
    const { [key]: _, ...missing } = input();
    assert.throws(() => runRound(missing), new RegExp(`- "${key}" must be .*, got nothing`), key);
  }
  // Every problem at once.
  assert.throws(() => runRound({ ...input(), public_repo: 'public', comments: null, reveiw_md: '' }), (err) =>
    /unknown input "reveiw_md"/.test(err.message) && /"public_repo" must be true or false/.test(err.message) && /"comments" must be/.test(err.message));
  assert.throws(() => runRound(null), /must be a JSON object/);
  // A comment that doesn't say who wrote it, on what kind of account, or whether it was edited.
  for (const over of [{ id: undefined }, { lastEditedAt: undefined }, { author: undefined }, { author: { login: 'owner' } }, { createdAt: undefined }]) {
    assert.throws(() => runRound(input({ comments: [comment('owner', 'x', 1, over)] })), /"comments" must be the PR's comments from GraphQL/);
  }
  // Paging that stopped early would lose rounds or changed paths.
  assert.throws(() => runRound(input({ comments_total: 101 })), /"comments" has 0 entries, but the PR has 101: fetch every page/);
  assert.throws(() => runRound(input({ changed_files_total: 2 })), /"changed_files" has 1 entries, but the PR has 2/);
  // A run that never reviewed needs only what it can know.
  for (const key of FAILURE_KEYS.filter((k) => k !== 'failure')) {
    const { [key]: _, ...missing } = { head_sha: SHA[1], pr_head_sha: SHA[1], failure: { status: 'guard-failed', reason: 'x' } };
    assert.throws(() => runRound(missing), new RegExp(`"${key}" must be`));
  }
  assert.throws(() => runRound({ head_sha: SHA[1], pr_head_sha: SHA[1], failure: { status: 'clean', reason: 'x' } }), /"failure" must be null, or/);
});

test('the command writes the result and fails on anything but clean', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-round-'));
  try {
    const run = (text) => {
      const [inFile, outFile] = [path.join(dir, 'in.json'), path.join(dir, 'out.json')];
      fs.rmSync(outFile, { force: true });
      fs.writeFileSync(inFile, typeof text === 'string' ? text : JSON.stringify(text));
      const p = spawnSync(process.execPath, [path.join(__dirname, 'review-round.js'), '--input', inFile, '--out', outFile], { encoding: 'utf8' });
      return { ...p, out: fs.existsSync(outFile) ? JSON.parse(fs.readFileSync(outFile, 'utf8')) : null };
    };
    const clean = run(input());
    assert.strictEqual(clean.status, 0, clean.stderr);
    assert.strictEqual(clean.out.status, 'clean');
    assert.strictEqual(clean.stdout.trim(), 'clean · round 1 · risk LOW');
    const blocked = run(input({ report: report([high()]) }));
    assert.deepStrictEqual([blocked.status, blocked.out.status], [1, 'blocked']);
    const stale = run(input({ pr_head_sha: SHA[2] }));
    assert.deepStrictEqual([stale.status, stale.out.stale], [1, true]);
    // Wrong input writes nothing, and never quotes the file.
    const broken = run('{"report": secret');
    assert.deepStrictEqual([broken.status, broken.out], [2, null]);
    assert.doesNotMatch(broken.stderr, /secret/);
    assert.strictEqual(run({}).status, 2);
    assert.strictEqual(spawnSync(process.execPath, [path.join(__dirname, 'review-round.js')]).status, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
