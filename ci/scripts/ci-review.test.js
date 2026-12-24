'use strict';

// The review job end to end: a real git repo, a local server that answers as
// GitHub's API does, and a report written where the model would write it.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { diffShape, main, RESTORED } = require('./ci-review');
const prBody = require('./pr-body');
const pub = require('./publish');

const BODY = `Add a retry.\n\nRefs #7\n<!-- ${pub.PR_BODY_MARKER} ${Buffer.from(JSON.stringify({ runtime_verification: 'PASS', runtime_ran: 'the replay' })).toString('base64')} -->`;

async function harness(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-review-'));
  const repo = path.join(root, 'repo');
  const cwd = process.cwd();
  fs.mkdirSync(repo);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const commit = (files, message) => {
    for (const [name, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true });
      fs.writeFileSync(path.join(repo, name), text);
      git('add', name);
    }
    git('commit', '-q', '-m', message);
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q', '-b', 'main');
  git('update-ref', 'refs/remotes/origin/main', commit({ 'src/a.js': 'one\n', '.github/CODEOWNERS': '* @owner\n', 'REVIEW.md': '# Rules\n' }, 'base'));

  const s = {
    pull: { id: 'PR_1', body: BODY, isDraft: false, headRefOid: null, baseRefName: 'main', changedFiles: 1, closingIssuesReferences: { nodes: [] } },
    comments: [], inline: [], resolved: [], labels: [], labeled: [], edits: 0, clock: 0, tokens: {},
  };
  const now = () => new Date(Date.UTC(2026, 11, 24, 10, s.clock++)).toISOString();
  const add = (type, login, body) => {
    const c = { id: `IC_${s.comments.length + 1}`, url: `https://github.test/c${s.comments.length + 1}`, author: { __typename: type, login }, body, createdAt: now(), lastEditedAt: null };
    s.comments.push(c);
    return c;
  };
  s.say = (body, login = 'owner') => add('User', login, body);
  s.label = (type, login, name = 'needs-human-review') => s.labeled.push({ actor: { __typename: type, login }, label: { name } });
  const routes = (method, url, body) => {
    if (url === '/graphql') {
      const v = body.variables;
      if (body.query.includes('resolveReviewThread')) return s.resolved.push(v.id), {};
      if (body.query.includes('updateIssueComment')) {
        const c = s.comments.find((x) => x.id === v.id);
        Object.assign(c, { body: v.body, lastEditedAt: now() });
        s.edits++;
        return { data: {} };
      }
      const page = (nodes) => ({ totalCount: nodes.length, pageInfo: { hasNextPage: false }, nodes });
      const pr = body.query.includes('LABELED_EVENT') ? { timelineItems: { nodes: s.labeled } }
        : body.query.includes('reviewThreads') ? { reviewThreads: page(s.inline.map((c) => ({ id: `PRRT_${c.id}`, isResolved: s.resolved.includes(`PRRT_${c.id}`), comments: { totalCount: 1 + (c.replies || 0), nodes: [{ databaseId: c.id }] } }))) }
        : body.query.includes('comments(') ? { comments: page(s.comments) } : s.pull;
      return { data: { repository: { isPrivate: true, pullRequest: pr } } };
    }
    const at = url.replace('/repos/o/r', '');
    if (at.startsWith('/pulls/5/files')) return [{ filename: 'src/a.js', patch: '@@ -1 +1,2 @@\n one\n+two' }];
    if (at.startsWith('/contents/.github/pull_request_template.md') && s.template) return { content: Buffer.from(s.template).toString('base64') };
    if (at === '/issues/7') return { title: 'Retries', body: null };
    if (at === '/pulls/5/comments') return s.inline.push({ id: 100 + s.inline.length, ...body }), s.inline[s.inline.length - 1];
    if (method === 'DELETE' && at.startsWith('/pulls/comments/')) return s.inline.splice(s.inline.findIndex((c) => c.id === Number(at.split('/').pop())), 1), [];
    if (at === '/issues/5/comments') return { html_url: add('Bot', 'claude-reborn', body.body).url };
    if (at.startsWith('/issues/5/labels')) {
      if (body) s.label('Bot', 'claude-reborn', body.labels[0]);
      return s.labels.push(`${method} ${body ? body.labels[0] : at.split('/').pop()}`), [];
    }
    return null;
  };
  const server = http.createServer((req, res) => {
    let text = '';
    req.on('data', (d) => { text += d; });
    req.on('end', () => {
      const write = req.method !== 'GET' && !(req.url === '/graphql' && !text.includes('mutation'));
      (s.tokens[req.headers.authorization] ||= new Set()).add(write ? 'write' : 'read');
      if (s.failNext && s.failNext(text, req.url)) {
        s.failNext = null;
        s.failed = (s.failed || 0) + 1;
        res.writeHead(502).end('{}');
        return;
      }
      const out = routes(req.method, req.url, text ? JSON.parse(text) : undefined);
      res.writeHead(out === null ? 404 : 200, { 'content-type': 'application/json' }).end(JSON.stringify(out === null ? { message: 'Not Found' } : out));
    });
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  process.chdir(repo);
  t.after(() => {
    process.chdir(cwd);
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  const dir = path.join(root, 'review');
  const env = {
    GITHUB_EVENT_PATH: path.join(root, 'event.json'), GITHUB_OUTPUT: path.join(root, 'output'), GITHUB_REPOSITORY: 'o/r', GITHUB_RUN_ATTEMPT: '1',
    GITHUB_API_URL: `http://127.0.0.1:${server.address().port}`, GITHUB_TOKEN: 'read', APP_TOKEN: 'app', BOT_LOGIN: 'claude-reborn', CHECK_RESULT: 'success',
    HAS_APP: 'true', HAS_CLAUDE_TOKEN: 'true', REVIEW_DIR: dir, EXECUTION_FILE: path.join(root, 'session.json'),
  };
  const logs = [];
  const step = async (command, over = {}) => {
    fs.writeFileSync(env.GITHUB_OUTPUT, '');
    const log = console.log;
    console.log = (line) => logs.push(line);
    try {
      const code = await main([command], { ...env, ...over });
      return { code, out: Object.fromEntries(fs.readFileSync(env.GITHUB_OUTPUT, 'utf8').split('\n').filter(Boolean).map((l) => l.split('='))) };
    } finally {
      console.log = log;
    }
  };
  /** A push, then what the PR event says. */
  s.push = (files, message) => {
    s.pull.headRefOid = commit(files, message);
    s.event();
    return s.pull.headRefOid;
  };
  s.event = (over = {}) => fs.writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({ pull_request: { number: 5, draft: false, head: { sha: s.pull.headRefOid, repo: { full_name: 'o/r' } }, ...over } }));
  s.report = (findings, over = {}) => fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify({ kind: 'review', range: 'a...b', one_way_door: false, findings, gaps: [], ...over }));
  /** The whole job, with `findings` as what the model wrote. */
  s.review = async (findings, over) => {
    const { out } = await step('prepare', over);
    if (out.mode === 'review' && findings) {
      s.report(findings);
      fs.writeFileSync(env.EXECUTION_FILE, JSON.stringify([{ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't', name: 'Read', input: { file_path: 'src/a.js' } }] } }, { type: 'result' }]));
      await step('check', over);
    }
    const posted = await step('publish', over);
    if (posted.out.close_threads) assert.strictEqual((await step('close-threads', { APP_TOKEN: 'threads' })).code, 0);
    return { mode: out.mode, ...posted };
  };
  return Object.assign(s, { step, dir, logs, env, git });
}

const HIGH = {
  id: 'F1', status: 'introduced', severity: 'HIGH', file: 'src/a.js', line: 2, what: 'retries double-charge', failure: 'a retry → two charges', impact: 'paying users',
  consequence: 'charged twice', blast_radius: 'one user', trigger: 'a retry', evidence: 'traced', reversible: false, fix: 'make it idempotent', perf_regression: false,
};

test('a PR from its first review to a clean one', async (t) => {
  const s = await harness(t);
  s.push({ 'src/a.js': 'one\ntwo\n' }, 'feat: retry');

  // Round 1: the reviewer gets files, and a HIGH finding blocks the PR.
  const prepared = await s.step('prepare');
  assert.deepStrictEqual([prepared.code, prepared.out.mode], [0, 'review']);
  const read = (name) => fs.readFileSync(path.join(s.dir, name), 'utf8');
  assert.match(read('diff.patch'), /^\+two$/m);
  assert.match(read('commits.txt'), /feat: retry/);
  assert.doesNotMatch(read('scope.md'), /<!--/);
  assert.strictEqual(read('base/src/a.js'), 'one\n');
  assert.strictEqual(read('REVIEW.md'), '# Rules\n');
  assert.match(read('scope.md'), /Add a retry\.[\s\S]*## The linked issue, #7: Retries\n\n\(no description\)/);
  assert.strictEqual(read('previous-rounds.md'), '');
  assert.strictEqual(JSON.parse(read('run.json')).kind, 'review');

  const r1 = await s.review([HIGH]);
  assert.strictEqual(r1.code, 1);
  assert.deepStrictEqual(s.inline.map((c) => [c.path, c.line, c.commit_id]), [['src/a.js', 2, s.pull.headRefOid]]);
  assert.strictEqual(s.comments.length, 2);
  assert.deepStrictEqual(pub.decodeState(s.comments[0].body).threads, { F1: 'PRRT_100' });
  assert.match(s.comments[1].body, /## Round 1 [\s\S]*\*\*F1\*\* \[HIGH\][\s\S]*Session record[\s\S]*Read {2}src\/a\.js/);
  assert.deepStrictEqual(s.labels, ['POST needs-human-review']);

  // An edit to the body calls no model and posts nothing.
  s.pull.body += '\n';
  assert.deepStrictEqual(await s.review(null), { mode: 'regrade', code: 1, out: {} });
  assert.strictEqual(s.comments.length, 2);

  // An /accept, then "Re-run jobs": graded again, clean, still no model.
  s.say('/accept F1 the gateway drops duplicates');
  const accepted = await s.review(null, { GITHUB_RUN_ATTEMPT: '2' });
  assert.deepStrictEqual([accepted.mode, accepted.code], ['regrade', 0]);
  assert.match(s.comments[1].body, /## Round 2 [\s\S]*- no new findings/);
  assert.strictEqual(s.edits, 1);

  // A push that fixes it: the thread closes and the overview strikes it.
  const fix = s.push({ 'src/a.js': 'one\ntwo, once\n' }, 'fix: charge once');
  const again = await s.step('prepare');
  assert.strictEqual(again.out.mode, 'review');
  assert.match(read('previous-rounds.md'), /retries double-charge[\s\S]*Findings as stored: \[\{"id":"F1"/);
  assert.doesNotMatch(read('previous-rounds.md'), /<!--/);
  assert.match(read('since-last-round.patch'), /two, once/);
  const r3 = await s.review([{ id: 'F1', status: 'resolved', severity: 'HIGH', security: false, what: 'gone', fix_commit: fix.slice(0, 7) }]);
  assert.strictEqual(r3.code, 0);
  assert.deepStrictEqual(s.resolved, ['PRRT_100']);
  assert.match(s.comments[1].body, /^- ~~\*\*F1\*\* .*~~ resolved in round 3$/m);

  // One retry, so the reviewer hears it all at once: a bad field, and an ID a resolved finding had.
  s.push({ 'src/a.js': 'one\nthree\n' }, 'feat: more');
  await s.step('prepare');
  s.report([{ ...HIGH, evidence: 'reproduced' }]);
  assert.strictEqual((await s.step('check')).out.valid, 'false');
  assert.match(read('errors.txt'), /"evidence" must be[\s\S]*F1 was resolved in an earlier round/);
  assert.strictEqual(read('errors.txt').match(/"evidence" must be/g).length, 1);

  // The job's token only ever read; the App's only wrote, beside finding its threads.
  assert.deepStrictEqual([...s.tokens['Bearer read']], ['read']);
  assert.ok(s.tokens['Bearer app'].has('write'));
  assert.deepStrictEqual([...s.tokens['Bearer threads']], ['write']);
});

test("a thread that couldn't be closed is retried next round, unless a person replied or it is closed", async (t) => {
  const s = await harness(t);
  s.push({ 'src/a.js': 'one\ntwo\n' }, 'feat: retry');
  await s.review([HIGH, { ...HIGH, id: 'F2' }]);
  const fix = s.push({ 'src/a.js': 'one\nfixed\n' }, 'fix: x').slice(0, 7);
  const gone = (id) => ({ id, status: 'resolved', severity: 'HIGH', security: false, what: 'gone', fix_commit: fix });
  s.inline[1].replies = 1;
  s.failNext = (body) => body.includes('resolveReviewThread');
  const r2 = await s.review([gone('F1'), gone('F2')]);
  assert.deepStrictEqual([r2.code, r2.out.close_threads, s.resolved], [0, 'true', ['PRRT_101']], "F1's close failed, and the round still passed");
  assert.match(s.logs.join('\n'), /::warning::closing F1's thread failed/);
  s.resolved.length = 0;
  s.push({ 'src/a.js': 'one\nmore\n' }, 'feat: y');
  // The reviewer lists what earlier rounds resolved again.
  await s.review([gone('F1'), gone('F2')]);
  assert.deepStrictEqual(s.resolved, ['PRRT_100'], 'someone opened F2 again after replying to it');
  s.push({ 'src/a.js': 'one\nmost\n' }, 'feat: z');
  assert.deepStrictEqual((await s.review([])).out, {}, 'nothing left to close, so no token is made');
});

test("a clean round takes off the App's own label, never one a person put on", async (t) => {
  const s = await harness(t);
  s.push({ 'src/a.js': 'one\ntwo\n' }, 'feat: retry');
  const labelsAfter = async (...who) => {
    s.comments.length = s.labeled.length = s.labels.length = 0;
    for (const [type, login, name] of who) s.label(type, login, name);
    assert.strictEqual((await s.review([])).code, 0);
    return s.labels;
  };
  assert.deepStrictEqual(await labelsAfter(['User', 'owner'], ['Bot', 'claude-reborn']), ['DELETE needs-human-review']);
  assert.deepStrictEqual(await labelsAfter(['Bot', 'claude-reborn'], ['User', 'owner']), []);
  assert.deepStrictEqual(await labelsAfter(['User', 'claude-reborn'], ['Bot', 'claude-reborn', 'bug']), []);
  assert.deepStrictEqual(await labelsAfter(), []);
});

test("the PR's own .gitattributes hides nothing from the reviewer", async (t) => {
  const s = await harness(t);
  s.git('update-ref', 'refs/remotes/origin/main', s.push({ '.gitattributes': 'test/ export-ignore\n', 'test/a.js': 'old test\n' }, 'base'));
  s.push({ '.gitattributes': '*.js -diff\n', 'src/a.js': 'one\nhidden\n', 'test/a.js': '\n' }, 'feat: x');
  assert.strictEqual((await s.step('prepare')).out.mode, 'review');
  const patch = fs.readFileSync(path.join(s.dir, 'diff.patch'), 'utf8');
  assert.match(patch, /^\+hidden$/m);
  assert.doesNotMatch(patch, /Binary files/);
  assert.strictEqual(fs.readFileSync(path.join(s.dir, 'base/test/a.js'), 'utf8'), 'old test\n');
  assert.ok(!fs.existsSync(path.join(s.dir, 'head')), 'nothing the action restores changed');
  // Nor its .gitmodules a submodule's new commit; and the PR's version of a
  // file the action restores is in the input folder.
  const sub = (sha) => s.git('update-index', '--add', '--cacheinfo', `160000,${sha},lib`);
  sub('a'.repeat(40));
  s.git('update-ref', 'refs/remotes/origin/main', s.push({ '.gitmodules': '[submodule "lib"]\n\tpath = lib\n\turl = https://x.test/lib\n\tignore = all\n', 'AGENTS.md': 'old\n' }, 'base'));
  sub('b'.repeat(40));
  s.push({ 'AGENTS.md': 'new\n' }, 'docs: x');
  await s.step('prepare');
  assert.match(fs.readFileSync(path.join(s.dir, 'diff.patch'), 'utf8'), /^\+Subproject commit b{40}$/m);
  assert.deepStrictEqual(fs.readdirSync(path.join(s.dir, 'head')), ['AGENTS.md']);
  assert.strictEqual(fs.readFileSync(path.join(s.dir, 'head/AGENTS.md'), 'utf8'), 'new\n');
  assert.ok(!fs.existsSync(path.join(s.dir, 'base.index')));
  assert.strictEqual(s.git('ls-files', '-s', 'lib').slice(0, 9), '160000 bb', "the checkout's own index is left alone");
});

test('the reviewer is told every file the checkout holds the base copy of', () => {
  const text = fs.readFileSync(path.join(__dirname, '../reviewer.md'), 'utf8');
  const [list] = text.match(/The root\n[\s\S]*?are the base branch's copies/);
  assert.deepStrictEqual([...list.matchAll(/`([^`]+)`/g)].map((m) => m[1]).sort(), [...RESTORED].sort());
});

test('one server error does not lose a finished review, and a failed write is not repeated', async (t) => {
  const s = await harness(t);
  s.push({ 'src/a.js': 'one\ntwo\n' }, 'feat: retry');
  s.failNext = (body) => body.includes('query(');
  assert.strictEqual((await s.step('prepare')).out.mode, 'review');
  assert.strictEqual(s.failed, 1);
  s.report([HIGH]);
  await s.step('check');
  let inline;
  s.failNext = (body, url) => url.endsWith('/issues/5/comments') && (inline = s.inline.length);
  assert.strictEqual((await s.step('publish')).code, 1);
  assert.deepStrictEqual([s.failed, s.comments.length], [2, 0]);
  assert.deepStrictEqual([inline, s.inline.length], [1, 0], 'no thread is left that no round records');
  // The next run posts the round and its thread once.
  await s.step('publish');
  assert.deepStrictEqual([s.comments.length, s.inline.length], [2, 1]);
  assert.deepStrictEqual(Object.keys(pub.decodeState(s.comments[0].body).threads), ['F1']);
});

test('a diff and a file list larger than the 1 MiB default are read whole', async (t) => {
  const s = await harness(t);
  const blob = s.git('rev-parse', 'HEAD:src/a.js');
  // About 1.3 MB of `git diff --raw -z`, and as much of file names.
  const pages = Array.from({ length: 12000 }, (_, i) => `100644 ${blob}\tdocs/a-fairly-long-directory-name-to-pad-each-raw-diff-entry/page-${String(i).padStart(5, '0')}.md\n`);
  const add = (lines) => {
    execFileSync('git', ['update-index', '--add', '--index-info'], { input: lines.join('') });
    s.git('commit', '-q', '-m', 'docs: pages');
    return s.git('rev-parse', 'HEAD');
  };
  const docs = add(pages);
  assert.deepStrictEqual(diffShape(`origin/main...${docs}`, docs), { docs_only: true, only_workflows: false });
  // The last entry of both lists counts.
  const code = add([`100644 ${blob}\tz.js\n`]);
  assert.strictEqual(diffShape(`origin/main...${code}`, code).docs_only, false);
});

test('a report of the wrong shape goes back to the reviewer, and a failed session leaves its record', async (t) => {
  const s = await harness(t);
  s.push({ 'src/a.js': 'one\ntwo\n' }, 'feat: retry');
  await s.step('prepare');
  for (const text of ['null', '[]', '"x"', '5', '{"findings":{}}', '{"gaps":5}']) {
    fs.writeFileSync(path.join(s.dir, 'report.json'), text);
    assert.deepStrictEqual(await s.step('check'), { code: 0, out: { valid: 'false' } }, text);
  }
  s.report([{ ...HIGH, evidence: 'reproduced' }]);
  assert.strictEqual((await s.step('check')).out.valid, 'false');
  assert.match(fs.readFileSync(path.join(s.dir, 'errors.txt'), 'utf8'), /\(F1\): "evidence" must be one of traced, inferred/);
  // The session failed, so nothing ran the check: publish keeps the record.
  await s.step('prepare');
  fs.writeFileSync(s.env.EXECUTION_FILE, JSON.stringify([{ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't', name: 'Read', input: { file_path: 'src/a.js' } }] } }]));
  await s.step('publish');
  assert.match(s.comments[0].body, /left no report[\s\S]*Read {2}src\/a\.js/);
});

test('a review that did not work is posted as failed, and never prints why it quotes', async (t) => {
  const s = await harness(t);
  s.push({ 'src/a.js': 'one\ntwo\n' }, 'feat: retry');
  // The session died: no report.
  assert.deepStrictEqual((await s.review(null)).code, 1);
  assert.match(s.comments[0].body, /`review-failed`[\s\S]*left no report\. If the Claude token expired, run `claude setup-token`[\s\S]*no transcript/);
  // A report a script rejects: the reviewer hears all of it, the log and the PR only a count.
  await s.step('prepare');
  s.report([{ ...HIGH, file: '/abs/hush.js' }], { gaps: [`token\tghp_${'a1B2'.repeat(9)}`] });
  assert.strictEqual((await s.step('check')).out.valid, 'false');
  const errors = fs.readFileSync(path.join(s.dir, 'errors.txt'), 'utf8');
  assert.match(errors, /repo-relative/);
  assert.match(errors, /looks like a secret/);
  assert.doesNotMatch(errors, /a1B2/);
  assert.strictEqual((await s.step('publish')).code, 1);
  assert.match(s.comments[1].body, /the reviewer's report failed \d checks, and a retry didn't fix it/);
  assert.doesNotMatch([...s.logs, s.comments[1].body].join('\n'), /hush|a1B2/);
  // A fix the branch doesn't hold.
  await s.step('prepare');
  s.report([{ id: 'F1', status: 'resolved', severity: 'HIGH', security: false, what: 'gone', fix_commit: 'abc1234' }]);
  assert.strictEqual((await s.step('check')).out.valid, 'false');
  // No Claude token.
  assert.strictEqual((await s.review(null, { HAS_CLAUDE_TOKEN: 'false' })).mode, 'failed');
  assert.match(s.comments[2].body, /`guard-failed`[\s\S]*CLAUDE_CODE_OAUTH_TOKEN secret is missing/);
  assert.ok(s.comments.every((c) => pub.decodeState(c.body) === null), 'no failed run leaves a round');
});

test('a fork, a draft, a missing App and a newer commit fail before anything is posted', async (t) => {
  const s = await harness(t);
  const sha = s.push({ 'src/a.js': 'one\ntwo\n' }, 'feat: retry');
  const fails = async (why, over) => {
    assert.deepStrictEqual(await s.step('prepare', over), { code: 1, out: {} });
    assert.match(s.logs[s.logs.length - 1], why);
  };
  s.event({ head: { sha, repo: { full_name: 'someone/r' } } });
  await fails(/PR from a fork \(someone\/r\)/);
  s.event({ head: { sha, repo: null } });
  await fails(/PR from a fork/);
  s.event({ draft: true });
  await fails(/draft PR/);
  s.event();
  await fails(/App's ID or private key/, { HAS_APP: 'false' });
  // A push while the model runs: nothing is posted for the old commit.
  await s.step('prepare');
  s.report([HIGH]);
  await s.step('check');
  s.pull.headRefOid = 'f'.repeat(40);
  assert.strictEqual((await s.step('publish')).code, 1);
  await fails(/newer commit/);
  assert.deepStrictEqual([s.comments, s.inline], [[], []]);
});

test('pr-body: only dated scope entries may follow round 1, and the hidden data may change', async (t) => {
  const s = await harness(t);
  const run = async () => {
    const log = console.log;
    const lines = [];
    console.log = (l) => lines.push(l);
    try {
      return [await prBody.main(s.env), lines.join('\n')];
    } finally {
      console.log = log;
    }
  };
  s.push({ 'src/a.js': 'one\ntwo\n' }, 'feat: retry');
  s.pull.body = 'See .claude/dev/features/x';
  assert.match((await run())[1], /zero trace of \.claude\/dev/);
  s.pull.body = pub.writeAuthorData('x', { runtime_ran: 'notes in .claude/dev/x' });
  assert.match((await run())[1], /zero trace/, 'in the hidden data too');
  s.pull.body = 'anything goes before round 1';
  assert.strictEqual((await run())[0], 0);
  s.pull.body = BODY;
  await s.review([]);
  s.pull.body = `${BODY.replace(/<!--[\s\S]*/, '')}\n\n## Scope changes\n- 2026-12-24 also Y\n`;
  assert.deepStrictEqual(await run(), [0, 'the PR body passed']);
  // Text in a second marker is no hidden data: it would be scope nobody sees.
  s.pull.body = `${BODY}\n<!-- ${pub.PR_BODY_MARKER} The scope also covers X -->`;
  const [hidden, both] = await run();
  assert.strictEqual(hidden, 1);
  assert.match(both, /more than one marker[\s\S]*outside a "## Scope changes" section/);
  s.pull.body = BODY.replace('Add a retry', 'Add a queue');
  const [code, why] = await run();
  assert.strictEqual(code, 1);
  assert.match(why, /edited above the scope log/);
  s.comments[0].lastEditedAt = 'later';
  assert.match((await run())[1], /can't be compared with round 1/);
});

test("the PR template's sections are filled in before round 1, and no review starts until they are", async (t) => {
  const s = await harness(t);
  const template = '<!--\n## Not a section\n-->\n## Summary\n<!-- say what -->\n**Before:**\n\n## Testing\n1.\n';
  s.git('switch', '-q', '-c', 'template');
  s.template = template;
  s.push({ '.github/pull_request_template.md': template }, 'docs: template');
  s.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  s.push({ 'src/a.js': 'one\ntwo\n' }, 'feat: retry');
  const errors = (body, over) => prBody.bodyErrors(body, { rounds: [], template, ...over });
  const filled = '## Summary\n**Before:** none\n\n## testing\n1. run it\n';
  assert.deepStrictEqual(errors(filled), []);
  assert.deepStrictEqual(errors('## Summary\n**Before:**\n<!-- say what -->\n'), ['"## Summary" is not filled in', 'the PR template\'s "## Testing" section is missing']);
  // A heading in a fence or a comment is no section, and a fenced "<!--" hides nothing.
  assert.strictEqual(errors('## Summary\nx\n```\n## Testing\nx\n```\n').length, 1);
  assert.strictEqual(errors('## Summary\nx\n<!--\n## Testing\nx\n-->\n').length, 1);
  assert.deepStrictEqual(errors('## Summary\n```\n<!-- open\n```\nand `<!--` too\n## Testing\nx\n'), []);
  assert.deepStrictEqual(errors('anything', { template: null }), []);

  s.pull.body = 'Refs #7';
  const { code, out } = await s.step('prepare');
  assert.deepStrictEqual([code, out.mode], [1, undefined]);
  assert.match(s.logs.join('\n'), /the PR body fails its check, so nothing is reviewed yet/);
  assert.strictEqual(await prBody.main(s.env), 1);
  assert.deepStrictEqual(s.comments, []);

  s.pull.body = filled;
  assert.strictEqual((await s.review([])).code, 0);
  // From round 1 on a missing section could no longer be added.
  s.pull.body = `${filled}\n## Scope changes\n- 2026-12-24 also Y\n`;
  s.template = `${template}\n## New\n`;
  assert.strictEqual(await prBody.main(s.env), 0);
});
