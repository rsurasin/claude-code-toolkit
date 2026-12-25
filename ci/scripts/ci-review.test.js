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
    comments: [], inline: [], resolved: [], labels: [], labeled: [], edits: 0, clock: 0, tokens: {}, private: true, reports: [], revoked: [], refuse: {},
  };
  const now = () => new Date(Date.UTC(2026, 11, 24, 10, s.clock++)).toISOString();
  const add = (type, login, body) => {
    const c = { id: `IC_${s.comments.length + 1}`, url: `https://github.test/c${s.comments.length + 1}`, author: { __typename: type, login }, body, createdAt: now(), lastEditedAt: null };
    s.comments.push(c);
    return c;
  };
  s.say = (body, login = 'owner') => add('User', login, body);
  s.label = (type, login, name = 'needs-human-review') => s.labeled.push({ actor: { __typename: type, login }, label: { name } });
  // Private reports as GitHub answers for them: a read-only token gets an
  // empty comment list, but any comment by its ID.
  const advisories = (method, at, body, token) => {
    const [, id, , comment] = at.split('?')[0].slice(1).split('/');
    const app = { login: 'claude-reborn[bot]', type: 'Bot' };
    if (id === 'reports') {
      const r = { ghsa_id: `GHSA-${s.reports.length + 1}`, state: 'triage', author: app, comments: [], ...body };
      return s.reports.push(r), r;
    }
    if (!id) return s.reports.filter((r) => r.state === 'triage');
    const r = s.reports.find((x) => x.ghsa_id === id);
    if (comment) return r.comments.find((c) => c.id === Number(comment)) || null;
    if (method === 'GET') return token.includes('adv-read') ? [] : r.comments;
    const c = { id: 900 + s.reports.flatMap((x) => x.comments).length, user: app, body: body.body, created_at: now(), updated_at: null };
    return r.comments.push(Object.assign(c, { updated_at: c.created_at })), c;
  };
  const routes = (method, url, body, token) => {
    if (url === '/installation/token') return s.refuse.revoke || s.revoked.push(token), {};
    if (url.startsWith('/installation/repositories')) return { total_count: 1 };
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
      return { data: { repository: { isPrivate: s.private, pullRequest: pr } } };
    }
    const at = url.replace('/repos/o/r', '');
    if (at.startsWith('/security-advisories')) return advisories(method, at, body, token);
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
      const refused = s.revoked.includes(req.headers.authorization) ? 401 : Object.entries(s.refuse).find(([part, code]) => Number.isInteger(code) && `${req.method} ${req.url}`.includes(part));
      if (refused) {
        res.writeHead(refused === 401 ? 401 : refused[1]).end('{"message":"words of GitHub\'s own"}');
        return;
      }
      const out = routes(req.method, req.url, text ? JSON.parse(text) : undefined, req.headers.authorization);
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
  s.event = (over = {}) => fs.writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({ pull_request: { number: 5, draft: false, user: { login: 'owner' }, base: { ref: 'main' }, head: { sha: s.pull.headRefOid, repo: { full_name: 'o/r' } }, ...over } }));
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
  await fails(/App's client ID or private key/, { HAS_APP: 'false' });
  // A push while the model runs: nothing is posted for the old commit.
  await s.step('prepare');
  s.report([HIGH]);
  await s.step('check');
  s.pull.headRefOid = 'f'.repeat(40);
  assert.strictEqual((await s.step('publish')).code, 1);
  await fails(/newer commit/);
  assert.deepStrictEqual([s.comments, s.inline], [[], []]);
});

test('a PR by Dependabot passes only if it moves pins, with no secrets, no model and no post', async (t) => {
  const s = await harness(t);
  const pin = (action, sha, version) => `    - uses: ${action}@${sha} # ${version}\n`;
  const action = (sha, version) => `runs:\n  steps:\n${pin('anthropics/claude-code-action', sha, version)}`;
  const workflow = (sha, version) => `jobs:\n  check:\n    steps:\n${pin('actions/checkout', sha, version)}`;
  // The actions' own repos, where git looks up the tags.
  const server = path.join(path.dirname(s.dir), 'server');
  const release = (name, version, ...how) => {
    const at = path.join(server, name);
    fs.mkdirSync(at, { recursive: true });
    s.git('-C', at, 'init', '-q');
    s.git('-C', at, 'commit', '-q', '--allow-empty', '-m', version);
    s.git('-C', at, 'tag', ...how, version);
    return s.git('-C', at, 'rev-parse', 'HEAD');
  };
  const A = 'a'.repeat(40);
  const checkout = release('actions/checkout', 'v7.0.1');
  const reviewer = release('anthropics/claude-code-action', 'v1.0.2', '-a', '-m', 'annotated');
  s.git('switch', '-q', '-c', 'pins');
  s.push({ 'ci/action.yml': action(A, 'v1.0.1'), '.github/workflows/ci.yml': workflow(A, 'v4.4.0') }, 'ci: pins');
  s.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  const bare = { APP_TOKEN: '', HAS_APP: 'false', HAS_CLAUDE_TOKEN: 'false', GITHUB_SERVER_URL: `file://${server}` };
  const run = async (login = 'dependabot[bot]', over) => {
    s.event({ user: login && { login }, ...over });
    s.logs.length = 0;
    return [await s.step('dependabot', bare), s.logs.join('\n')];
  };

  s.push({ '.github/workflows/ci.yml': workflow(checkout, 'v7.0.1') }, 'ci: bump checkout');
  let [result, log] = await run();
  assert.deepStrictEqual(result, { code: 0, out: { dependabot: 'true' } });
  assert.match(log, /passed without a model/);
  assert.doesNotMatch(log, /notice/);

  // Main moving on is no change of the PR's.
  const head = s.pull.headRefOid;
  s.git('switch', '-q', '--detach', 'origin/main');
  s.push({ 'src/a.js': 'moved on\n' }, 'feat: other');
  s.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  s.git('switch', '-q', '--detach', head);
  s.pull.headRefOid = head;
  assert.strictEqual((await run())[0].code, 0);

  s.push({ 'ci/action.yml': action(reviewer, 'v1.0.2') }, 'ci: bump the reviewer');
  [result, log] = await run();
  assert.strictEqual(result.code, 0);
  assert.match(log, new RegExp(`::notice::.*SENSITIVE_PATHS.*compare/${A}\\.\\.\\.${reviewer}`));

  // A SHA that isn't its label's tag, then an action whose tags can't be read.
  const good = s.pull.headRefOid;
  s.push({ '.github/workflows/ci.yml': workflow('b'.repeat(40), 'v7.0.1') }, 'ci: bump checkout again');
  [result, log] = await run();
  assert.strictEqual(result.code, 1);
  assert.match(log, new RegExp(`::error::\\.github/workflows/ci\\.yml:4 is labelled v7\\.0\\.1, but actions/checkout has that tag on ${checkout}`));
  assert.doesNotMatch(log, /passed/);
  s.git('switch', '-q', '--detach', good);
  s.pull.headRefOid = good;
  fs.renameSync(server, `${server}-gone`);
  [result, log] = await run();
  assert.strictEqual(result.code, 1);
  assert.match(log, /::error::.*the tags of actions\/checkout can't be read/);
  fs.renameSync(`${server}-gone`, server);

  [result, log] = await run(undefined, { head: { sha: s.pull.headRefOid, repo: { full_name: 'someone/r' } } });
  assert.strictEqual(result.code, 1);
  assert.match(log, /PR from a fork/);

  // Everyone else, another bot too, goes on to the normal review.
  s.push({ 'src/b.js': 'new\n' }, 'feat: more');
  for (const login of ['owner', 'renovate[bot]', 'dependabot', null]) {
    assert.deepStrictEqual((await run(login))[0], { code: 0, out: { dependabot: 'false' } }, login);
  }
  [result, log] = await run();
  assert.strictEqual(result.code, 1);
  assert.match(log, /::error::src\/b\.js is not a YAML file\n::error::.*your own PR/);
  assert.deepStrictEqual([s.comments, s.inline, s.labels, s.tokens], [[], [], [], {}]);
});

test("the action's steps that make a token or run the model don't run for Dependabot", () => {
  const yml = fs.readFileSync(path.join(__dirname, '..', 'action.yml'), 'utf8');
  const steps = yml.split(/^    - name: /m).slice(1);
  assert.match(steps[0], /^Check a PR by Dependabot\n      id: author\n/);
  assert.doesNotMatch(steps[0], /if:|continue-on-error/);
  // Each step waits for the first one's answer, or for one that does.
  const waits = /^      if: .*(?:steps\.author\.outputs\.dependabot != 'true'|steps\.(\w+)\.(?:outputs\.(?:mode|valid|close_threads) (?:==|!=) '\w*'|outcome == 'success'))/m;
  const known = new Set();
  for (const step of steps.slice(1)) {
    const m = step.match(waits);
    assert.ok(m && (!m[1] || known.has(m[1])), step.split('\n')[0]);
    known.add((step.match(/^      id: ([\w-]+)/m) || [])[1]);
  }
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
  // Dependabot's body has no section of ours, and release notes can quote anything.
  s.pull.body = 'See .claude/dev/features/x';
  s.event({ user: { login: 'dependabot[bot]' } });
  assert.deepStrictEqual(await run(), [0, "Dependabot wrote this PR's body: passed unread"]);
  s.event({ user: { login: 'renovate[bot]' } });
  assert.strictEqual((await run())[0], 1);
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

const SECRET = { ...HIGH, security: true, what: 'SQL built from input', failure: 'a quote → another query' };
const ON = { PRIVATE_SECURITY_REPORTS: 'true' };
/** The job with the private report on: a read token before the model, a write token after it. */
const privately = (s) => {
  let n = 0;
  return async (findings, over = {}) => {
    const { out } = await s.step('prepare', { ADVISORIES_TOKEN: `adv-read-${++n}`, ...over });
    if (out.mode === 'review') {
      s.report(findings, over.report);
      fs.writeFileSync(s.env.EXECUTION_FILE, JSON.stringify([{ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't', name: 'Grep', input: { pattern: 'db.query', path: 'src/hush.js' } }] } }, { type: 'result' }]));
      await s.step('check');
    }
    return { mode: out.mode, ...(await s.step('publish', { ...ON, ADVISORIES_TOKEN: 'adv-write', ...over })) };
  };
};
const state = (s) => pub.decodeState(s.comments.filter((c) => c.body.startsWith('## Claude review — round')).pop().body);
/** Everything a stranger can see of the PR and its jobs. */
const isPublic = (s) => JSON.stringify([s.comments, s.inline, s.logs]);
const HUSH = /SQL built|another query|charged twice|src\/a\.js|hush|db\.query/;

test('withheld details go to one private report, and come back to the next round', async (t) => {
  const s = await harness(t);
  s.private = false;
  const review = privately(s);
  s.push({ 'src/a.js': 'one\ntwo\n' }, 'feat: retry');
  const r1 = await review([SECRET], { report: { gaps: ['src/a.js:2 has no test'], one_way_door: true, one_way_reason: 'opens src/a.js' } });
  assert.strictEqual(r1.code, 1);
  assert.strictEqual(s.reports.length, 1);
  assert.doesNotMatch(s.reports[0].summary + s.reports[0].description, HUSH);
  assert.match(s.reports[0].comments[0].body, /SQL built from input[\s\S]*Gap:\*\* src\/a\.js:2[\s\S]*db\.query in src\/hush\.js/);
  assert.match(s.comments[0].body, /- F1: details in private report GHSA-1/);
  assert.match(s.comments[1].body, /1 tool call, 0 refused, 0 failed\. What they read is withheld/);
  assert.deepStrictEqual(state(s).private_report, { id: 'GHSA-1', sent: { F1: 900 } });

  // An edit to the body grades the round again: nothing is sent, nothing changes.
  s.pull.body += '\n';
  assert.deepStrictEqual(await review(null), { mode: 'regrade', code: 1, out: {} });
  assert.strictEqual(s.reports[0].comments.length, 1);

  // Round 2: the reviewer reads what F1 was, with a token that is dead before the model starts.
  const fix = s.push({ 'src/a.js': 'one\nbound\n' }, 'fix: bind');
  await s.step('prepare', { ADVISORIES_TOKEN: 'adv-read-x' });
  assert.match(fs.readFileSync(path.join(s.dir, 'private-findings.md'), 'utf8'), /### F1 \[HIGH\][\s\S]*SQL built from input/);
  assert.ok(s.revoked.includes('Bearer adv-read-x'));
  assert.deepStrictEqual([...s.tokens['Bearer adv-read-x']], ['read', 'write'], 'the one write is the revoke');
  const gone = { id: 'F1', status: 'resolved', severity: 'HIGH', security: true, what: 'SQL built from input', fix_commit: fix.slice(0, 7) };
  assert.strictEqual((await review([gone])).code, 0);
  assert.strictEqual(s.reports.length, 1);
  assert.match(s.reports[0].comments[1].body, /## Round 2 of PR #5[\s\S]*resolved/);

  // Round 3 leaves F1 out. Its gaps and its record can still describe it.
  s.push({ 'src/a.js': 'one\nmore\n' }, 'feat: more');
  assert.strictEqual((await review([], { report: { gaps: ['src/a.js:2 is bound now'] } })).code, 0);
  assert.match(s.reports[0].comments[2].body, /No security finding was reported[\s\S]*is bound now/);
  assert.doesNotMatch(isPublic(s), HUSH);
});

test("a report that can't be sent leaves the review's result alone, and a later round sends it", async (t) => {
  const s = await harness(t);
  s.private = false;
  const review = privately(s);
  const failsWith = async (why, over, refuse = {}) => {
    s.comments.length = 0;
    s.refuse = refuse;
    const { code } = await review([SECRET], over);
    s.refuse = {};
    assert.strictEqual(code, 1, 'blocked by its severity, as without a report');
    assert.match(s.comments[0].body, new RegExp(`- F1: details withheld and not in a private report \\(${why}\\): run a security review locally`));
    assert.match(s.logs.join('\n'), new RegExp(`::warning::the withheld details were not sent to a private report: ${why}`));
    assert.doesNotMatch(isPublic(s), HUSH);
    assert.doesNotMatch(isPublic(s), /words of GitHub/);
  };
  s.push({ 'src/a.js': 'one\ntwo\n' }, 'feat: retry');
  await failsWith('the review App has no access to security advisories', { ADVISORIES_TOKEN: '' });
  await failsWith('GitHub answered 403', {}, { 'POST /repos/o/r/security-advisories/reports': 403 });
  assert.strictEqual(s.reports.length, 0);
  // The report was opened, but its comment failed: the next round uses it.
  await failsWith('GitHub answered 502', {}, { 'POST /repos/o/r/security-advisories/GHSA-1/comments': 502 });
  assert.deepStrictEqual(state(s).private_report, { id: 'GHSA-1', sent: {}, failed: 'GitHub answered 502' });
  s.push({ 'src/a.js': 'one\nstill\n' }, 'feat: more');
  await review([SECRET]);
  assert.strictEqual(s.reports.length, 1);
  assert.deepStrictEqual(state(s).private_report, { id: 'GHSA-1', sent: { F1: 900 } });
  assert.match(s.comments[2].body, /- F1: details in private report GHSA-1/);
});

test('a run that died after opening the report does not open a second one', async (t) => {
  const s = await harness(t);
  s.private = false;
  const review = privately(s);
  s.push({ 'src/a.js': 'one\ntwo\n' }, 'feat: retry');
  s.failNext = (body, url) => url.endsWith('/issues/5/comments');
  assert.strictEqual((await review([SECRET])).code, 1);
  assert.deepStrictEqual([s.comments.length, s.reports.length], [0, 1]);
  await review([{ ...SECRET, what: 'the second review says it otherwise' }]);
  assert.strictEqual(s.reports.length, 1);
  assert.deepStrictEqual(state(s).private_report, { id: 'GHSA-1', sent: { F1: 901 } }, 'the state names the comment of the review it posts');
});

test("the model never starts while the read token could be alive, and starts without details it can't read", async (t) => {
  const s = await harness(t);
  s.private = false;
  s.push({ 'src/a.js': 'one\ntwo\n' }, 'feat: retry');
  s.refuse = { revoke: true };
  assert.deepStrictEqual(await s.step('prepare', { ADVISORIES_TOKEN: 'adv-read-1' }), { code: 1, out: {} });
  assert.match(s.logs.join('\n'), /could not be confirmed revoked/);
  // A run that stops early revokes it too.
  s.refuse = {};
  s.event({ draft: true });
  assert.strictEqual((await s.step('prepare', { ADVISORIES_TOKEN: 'adv-read-2' })).code, 1);
  assert.deepStrictEqual(s.revoked, ['Bearer adv-read-2']);

  s.event();
  await privately(s)([SECRET]);
  s.push({ 'src/a.js': 'one\nmore\n' }, 'feat: more');
  const without = async (over = {}) => {
    const { out } = await s.step('prepare', { ADVISORIES_TOKEN: `adv-read-${s.revoked.length + 9}`, ...over });
    assert.strictEqual(out.mode, 'review');
    assert.ok(!fs.existsSync(path.join(s.dir, 'private-findings.md')));
    return s.logs.join('\n');
  };
  assert.match(await without({ ADVISORIES_TOKEN: '' }), /was not read: the review App has no access/);
  s.reports[0].comments[0].updated_at = 'later';
  assert.match(await without(), /F1's details were not read: its comment in the private report was edited/);
  s.reports[0].comments.length = 0;
  assert.match(await without(), /can't be read: GitHub answered 404/);
  assert.doesNotMatch(isPublic(s), HUSH);
});

test('what the report never gets: existing findings alone, a secret, a failed review; and nothing when it is off', async (t) => {
  const s = await harness(t);
  s.private = false;
  const review = privately(s);
  const old = { ...SECRET, id: 'F2', status: 'existing', line: 1, perf_regression: undefined };
  s.push({ 'src/a.js': 'one\ntwo\n' }, 'feat: retry');
  await review([old]);
  assert.strictEqual(s.reports.length, 0);
  assert.match(s.comments[0].body, /- F2: details withheld and not in a private report: run a security review locally/);
  // One that joins an introduced finding goes along.
  s.push({ 'src/a.js': 'one\nthree\n' }, 'feat: more');
  await review([old, SECRET]);
  assert.deepStrictEqual(state(s).private_report, { id: 'GHSA-1', sent: { F1: 900, F2: 900 } });

  // The reviewer's report failed its check: only counts are public.
  s.push({ 'src/a.js': 'one\nfour\n' }, 'feat: four');
  await review([{ ...SECRET, evidence: 'reproduced' }]);
  assert.match(s.comments[s.comments.length - 1].body, /review-failed[\s\S]*1 tool call/);
  assert.strictEqual(s.reports[0].comments.length, 1);
  assert.doesNotMatch(isPublic(s), HUSH);

  // `check` rejects a report that quotes a secret; what is sent is scanned again.
  s.comments.length = s.reports.length = 0;
  await s.step('prepare');
  s.report([SECRET]);
  await s.step('check');
  s.report([{ ...SECRET, fix: `drop ghp_${'a1B2'.repeat(9)}` }]);
  await s.step('publish', { ...ON, ADVISORIES_TOKEN: 'adv-write' });
  assert.strictEqual(s.reports.length, 0);
  assert.match(s.comments[0].body, /not in a private report \(they hold what looks like a secret\)/);
  assert.doesNotMatch(isPublic(s), /a1B2/);

  // Off, everything is as it was: no call, no key in the state, the record in full.
  s.comments.length = s.reports.length = 0;
  await s.review([SECRET]);
  assert.strictEqual(s.reports.length, 0);
  assert.ok(!('private_report' in state(s)));
  assert.match(s.comments[0].body, /1 security finding with details withheld: run a security review locally/);
  assert.match(s.comments[1].body, /Read {2}src\/a\.js/);
});
