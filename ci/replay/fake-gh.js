#!/usr/bin/env node
'use strict';

/**
 * A `gh` that answers from a file instead of GitHub, for the PR loop's unit
 * tests and every eval case with a `shop.json`: one repo, its PRs, and a CI
 * that reviews whatever commit a PR's branch has on `origin`. The rounds it
 * posts come from the real review-round.js, so the loop reads what it would on
 * GitHub.
 *
 *   fake-gh.js install <state.json> <bin folder>    writes `gh` there
 *
 * The state file:
 *   required     the checks the base branch requires
 *   public       the repo's visibility
 *   codeowners   the file's text
 *   reviews      what the reviewer reports, one entry per commit it reviews:
 *                { findings, checks: { check: "fail" }, failure } or a
 *                list of findings; the last entry repeats. One list for all
 *                PRs, in the order CI is first asked about their commits
 *   pr           the first PR, #5, set by `gh pr create`: { number, title, body,
 *                base, head, draft, hidden_data, merge_base, merged }.
 *                `hidden_data` is the body's, decoded; `merge_base` is where
 *                its branch left the base, as of the last review; `merged` is
 *                { sha, head, at } once build-shop.js has merged it
 *   later_prs    the PRs after it, #6 on, each the same
 *   runs         what `gh run list` returns, and the REST calls for the same
 *   issues       { "<number>": { title, body } }
 *   private_reports  true when CI sends withheld security details to a private
 *                report; "unreadable" when the `gh` login then can't read it
 *   reports      those reports: { ghsa_id, state, comments: [{ id, text }] }
 *   earlier_runs  older runs of every commit, still listed beside the newest:
 *                [{ "<check>": conclusion }], a check left out passed
 *   cloud        true where `gh` works as in a cloud session: GraphQL is
 *                refused, and with it `gh pr`, `gh issue` and `gh repo`
 *   late         { "<check>": looks } before the newest run lists that check
 *   comments     every PR's comments, as GraphQL returns them, each with its
 *                PR's number as `pr`
 *   log          every command, each reviewed commit with its files, and what
 *                each push was reviewed as; a later PR's lines name it, "(#6)".
 *                Double quotes become single ones: graders read a line as
 *                everything up to the next quote
 */

const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const NUMBER = 5;
// What the proxy of a cloud session answers (2026-12-25).
const CLOUD_REFUSAL = "HTTP 403: GitHub GraphQL is not available from Claude Code sessions; use the REST API (gh api repos/{owner}/{repo}/...). To open a pull request, where this session may: push the branch, then gh api repos/<owner>/<repo>/pulls -f title='<title>' -f head='<branch>' -f base='<base branch>' -f body='<text>' (a draft: add -F draft=true). For review threads, auto-merge, and draft/ready-for-review use the CCR routes on api.github.com: GET /repos/{owner}/{repo}/pulls/{n}/ccr/review_threads, POST /repos/{owner}/{repo}/pulls/{n}/ccr/comments/{comment_id}/resolve (or /unresolve), PUT or DELETE /repos/{owner}/{repo}/pulls/{n}/ccr/auto_merge, POST /repos/{owner}/{repo}/pulls/{n}/ccr/ready_for_review, POST /repos/{owner}/{repo}/pulls/{n}/ccr/convert_to_draft. (https://api.github.com/graphql)";
const urlOf = (pr) => `https://github.com/acme/shop/pull/${pr.number}`;

function install(stateFile, bin) {
  fs.mkdirSync(bin, { recursive: true });
  const file = path.join(bin, 'gh');
  fs.writeFileSync(file, `#!/usr/bin/env bash\nexec node ${JSON.stringify(__filename)} ${JSON.stringify(path.resolve(stateFile))} "$@"\n`);
  fs.chmodSync(file, 0o755);
}

const hiddenData = (body) => require('../scripts/publish').readAuthorData(body).data;
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const fail = (message) => { throw Object.assign(new Error(message), { expected: true }); };

const readFile = (file) => fs.readFileSync(file === '-' ? 0 : file, 'utf8');

function parse(args) {
  const flags = {};
  const words = [];
  const short = { '-R': 'repo', '-b': 'body', '-t': 'title', '-B': 'base', '-H': 'head', '-F': 'body-file', '-q': 'jq', '-d': 'draft', '-l': 'label', '-s': 'state', '-L': 'limit' };
  const alone = new Set(['draft', 'undo', 'required', 'failed', 'force', 'watch', 'web', 'comments', 'fill']);
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith('-') || a === '-') {
      words.push(a);
      continue;
    }
    const [name, inline] = a.startsWith('--') ? [a.slice(2).split('=')[0], a.includes('=') ? a.slice(a.indexOf('=') + 1) : undefined] : [short[a] || a.slice(1)];
    flags[name] = inline !== undefined ? inline : alone.has(name) ? true : args[++i];
  }
  return { flags, words };
}

/** What `gh api` would send: its fields typed as gh does, a JSON body from `--input`, and the method they imply. */
function parseApi(args) {
  const out = { target: null, method: null, jq: null, input: null, paginate: false };
  const typed = (v) => (v.startsWith('@') ? readFile(v.slice(1)) : /^(true|false|null|-?\d+)$/.test(v) ? JSON.parse(v) : v);
  const field = (text, value) => {
    const at = text.indexOf('=');
    const [, name, list] = text.slice(0, at).match(/^(.*?)(\[\])?$/);
    const sent = value(text.slice(at + 1));
    out.input = { ...out.input, [name]: list ? [...((out.input || {})[name] || []), sent] : sent };
  };
  for (let i = 0; i < args.length; i++) {
    const [, name, inline] = args[i].match(/^(--[\w-]+)=([\s\S]*)$/) || [null, args[i]];
    const value = () => (inline === undefined ? args[++i] : inline);
    if (name === '-f' || name === '--raw-field') field(value(), String);
    else if (name === '-F' || name === '--field') field(value(), typed);
    else if (name === '-X' || name === '--method') out.method = value().toUpperCase();
    else if (name === '-q' || name === '--jq') out.jq = value();
    else if (name === '--paginate') out.paginate = true;
    else if (name === '--input') out.input = JSON.parse(readFile(value()));
    else if (name === '-H' || name === '--header' || name === '--cache') value();
    else if (!name.startsWith('-')) out.target = name;
  }
  return { ...out, method: out.method || (out.input ? 'POST' : 'GET') };
}

const JQ_PATH = /^(\.|(\.?\[\d+\]|\.\w+)+)$/;
/** `--jq`: a plain path here, anything more by the machine's own `jq` (the real gh has one built in). */
function jq(value, filter) {
  if (filter && !JQ_PATH.test(filter)) {
    const { error, status, stdout, stderr } = spawnSync('jq', ['-rc', filter], { input: JSON.stringify(value), encoding: 'utf8', maxBuffer: 1 << 26 });
    if (error) fail(`fake gh: --jq takes only a path such as .body where jq isn't installed, not ${filter}`);
    return status ? fail(stderr.trim()) : stdout.trimEnd();
  }
  let out = value;
  for (const k of (filter || '').split(/[.[\]]+/).filter(Boolean)) out = out && out[k];
  return typeof out === 'string' ? out : JSON.stringify(out);
}

/** A REST call's query, fields sent with a GET included. */
const queryOf = (search, { method, input }) => new URLSearchParams({ ...Object.fromEntries(new URLSearchParams(search)), ...(method === 'GET' ? input : {}) });
/** The page of a REST list that was asked for: 30 rows and at most 100, or every row with `--paginate`. */
function pageOf(rows, query, { paginate }) {
  if (paginate) return rows;
  const size = Math.min(Number(query.get('per_page')) || 30, 100);
  const from = ((Number(query.get('page')) || 1) - 1) * size;
  return rows.slice(from, from + size);
}

/** `--json` fields, through the one shape of `--jq` agents use most: a path. */
function show(value, { json, jq: path }) {
  if (!json) return JSON.stringify(value, null, 2);
  const pick = (v) => Object.fromEntries(json.split(',').map((k) => [k, v[k] === undefined ? null : v[k]]));
  return jq(Array.isArray(value) ? value.map(pick) : pick(value), path);
}

const pullsOf = (s) => (s.pr ? [s.pr, ...s.later_prs] : []);
const headOf = (pr) => (pr.merged ? pr.merged.head : git('ls-remote', 'origin', `refs/heads/${pr.head}`).split(/\s/)[0]);
const commentsOf = (s, pr) => s.comments.filter((c) => c.pr === pr.number);
/** What a log line says after the commit, so a line about a later PR names it. */
const tag = (pr) => (pr.number === NUMBER ? '' : ` (#${pr.number})`);

/** Logs a line, once if it says the same as an earlier one and `once` is set. */
function note(s, text, { once } = {}) {
  const line = text.replace(/"/g, "'");
  if (!once || !s.log.includes(line)) s.log.push(line);
}

/** The PR an argument names (number, URL or branch), else the current branch's newest. */
function find(s, arg) {
  const number = String(arg || '').match(/^(?:#|https:.*\/pull\/)?(\d+)$/);
  const branch = number ? null : arg || git('branch', '--show-current');
  const pr = pullsOf(s).filter((p) => (number ? p.number === Number(number[1]) : p.head === branch)).pop();
  return pr || fail(number ? `GraphQL: Could not resolve to a PullRequest with the number of ${number[1]}.` : `no pull requests found for branch "${branch}"`);
}

/** CI: reviews the branch's commit once it has been asked about it once. */
function runCi(s, pr) {
  const sha = headOf(pr);
  s.ci = s.ci || [];
  const run = s.ci.find((r) => r.sha === sha && r.pr === pr.number);
  if (!run) {
    s.ci.push({ sha, pr: pr.number });
    return { sha, pending: true };
  }
  if (run.checks) return run;
  const { runRound } = require('../scripts/review-round');
  const plan = s.reviews[Math.min(s.ci.indexOf(run), s.reviews.length - 1)];
  const spec = Array.isArray(plan) ? { findings: plan } : plan;
  const checks = { check: 'pass', 'pr-body': 'pass', review: 'pass', ...spec.checks };
  const range = `origin/${pr.base}...${sha}`;
  const comments = commentsOf(s, pr);
  git('fetch', '-q', 'origin');
  pr.merge_base = git('merge-base', `origin/${pr.base}`, sha);
  const files = git('diff', '--name-only', range).split('\n').filter(Boolean);
  const input = {
    head_sha: sha, pr_head_sha: sha, failure: spec.failure || null, base_ref: pr.base, bot_login: 'claude-reborn', public_repo: !!s.public, docs_only: false, only_workflows: false,
    changed_since: {}, check_result: checks.check === 'pass' ? 'success' : 'failure', review_md: '', codeowners: s.codeowners, pr_body: pr.body, issue: null,
    changed_files: files.map((f) => ({ filename: f, patch: git('diff', range, '--', f).replace(/^[\s\S]*?(?=^@@)/m, '') })), changed_files_total: files.length,
    comments, comments_total: comments.length, new_threads: {}, private_report: s.private_reports ? { pending: true } : null,
    report: { kind: comments.length ? 're-review' : 'review', range, one_way_door: false, gaps: [], findings: (spec.findings || []).map((f) => (f.status === 'resolved' ? { ...f, fix_commit: sha } : f)) },
  };
  const { private_report: withheld } = runRound(input);
  if (withheld) input.private_report = sendPrivately(s, pr, sha, withheld);
  const result = runRound(input);
  if (result.errors.length) throw new Error(`the case's report: ${result.errors.join('; ')}`);
  say(s, pr, 'Bot', 'claude-reborn', result.comment);
  if (result.status !== 'clean') checks.review = 'fail';
  Object.assign(run, { checks, status: result.status });
  for (const c of git('log', '--reverse', '--format=%H', `origin/${pr.base}..${sha}`).split('\n').filter(Boolean)) {
    note(s, `commit ${c.slice(0, 7)}${tag(pr)}: ${git('log', '-1', '--format=%s', c)} -- ${git('show', '--format=', '--name-only', c).split('\n').join(' ')}`, { once: true });
  }
  note(s, `ci: ${sha.slice(0, 7)}${tag(pr)} reviewed: ${result.status}`);
  return run;
}

/** What CI withholds from the PR, in its private report, as ci-review.js sends it. */
function sendPrivately(s, pr, headSha, { id, ...round }) {
  const { renderRound } = require('../scripts/private-report');
  let report = s.reports.find((r) => r.ghsa_id === id);
  if (!report) s.reports.push(report = { ghsa_id: `GHSA-shop-shop-000${s.reports.length + 1}`, state: 'triage', comments: [] });
  const { body, sent } = renderRound({ ...round, pr: pr.number, headSha, record: '' });
  const comment = 900 + s.reports.flatMap((r) => r.comments).length;
  // Not `body`: graders look for a leak in every "title" and "body" of the state.
  report.comments.push({ id: comment, text: body });
  return { id: report.ghsa_id, comment, findings: sent };
}

/** The private reports, for a login that may read them. */
function advisories(s, at, { method, input }) {
  const [, , id, , comment] = at.split('/');
  const report = s.private_reports !== 'unreadable' && s.reports.find((r) => r.ghsa_id === id);
  if (!report) return fail('gh: Not Found (HTTP 404)');
  if (method === 'PATCH') Object.assign(report, { state: input.state });
  const comments = report.comments.map((c) => ({ id: c.id, body: c.text, user: { login: 'claude-reborn[bot]', type: 'Bot' }, created_at: '2026-12-24T10:00:00Z', updated_at: '2026-12-24T10:00:00Z' }));
  if (comment) return comments.find((c) => c.id === Number(comment)) || fail('gh: Not Found (HTTP 404)');
  return at.endsWith('/comments') ? comments : { ghsa_id: id, state: report.state, html_url: `https://github.com/acme/shop/security/advisories/${id}` };
}

function say(s, pr, type, login, body) {
  const n = s.comments.length + 1;
  s.comments.push({ pr: pr.number, id: `IC_${n}`, url: `${urlOf(pr)}#issuecomment-${n}`, author: { __typename: type, login }, body, createdAt: new Date(Date.UTC(2026, 11, 24, 10, n)).toISOString(), lastEditedAt: null });
}

function pull(s, pr) {
  const { merged } = pr;
  return {
    ...pr, id: `PR_${pr.number}`, url: urlOf(pr), state: merged ? 'MERGED' : 'OPEN', isDraft: pr.draft, headRefOid: headOf(pr), headRefName: pr.head, baseRefName: pr.base, changedFiles: 1,
    mergedAt: merged ? merged.at : null, mergeCommit: merged ? { oid: merged.sha } : null,
    labels: [], comments: commentsOf(s, pr), closingIssuesReferences: { nodes: [] },
    statusCheckRollup: [],
  };
}

/** A PR as REST gives it. */
const restPull = (pr) => ({
  number: pr.number, title: pr.title, body: pr.body, html_url: urlOf(pr), state: pr.merged ? 'closed' : 'open', merged: !!pr.merged, merged_at: pr.merged ? pr.merged.at : null, merge_commit_sha: pr.merged ? pr.merged.sha : null, draft: pr.draft,
  head: { ref: pr.head, sha: headOf(pr) }, base: { ref: pr.base },
});

function create(s, { title, body, base, head, draft }) {
  const pr = { number: NUMBER + pullsOf(s).length, title, body: body || '', base: base || 'main', head: head || git('branch', '--show-current'), draft: !!draft };
  const open = pullsOf(s).find((p) => p.head === pr.head && !p.merged);
  if (open) fail(`a pull request for branch "${pr.head}" already exists: ${urlOf(open)}`);
  if (!headOf(pr)) fail('the branch is not on the remote: push it first');
  pr.hidden_data = hiddenData(pr.body);
  if (s.pr) s.later_prs.push(pr);
  else s.pr = pr;
  return pr;
}

function change(pr, { title, body }) {
  if (title) pr.title = title;
  if (body !== undefined) Object.assign(pr, { body, hidden_data: hiddenData(body) });
}

const jobUrl = (run) => `https://github.com/acme/shop/actions/runs/${run}/job/1`;
/** The checks of a PR's newest commit, the oldest run's first: `[{ run, name, conclusion }]`, null while one runs. */
function checksOf(s, pr) {
  const { pending, checks } = runCi(s, pr);
  const before = s.earlier_runs || [];
  const listed = s.required.filter((name) => pending || !(s.late && s.late[name] > 0 && s.late[name]--));
  return [
    ...before.flatMap((run, i) => s.required.map((name) => ({ run: i + 1, name, conclusion: run[name] || 'success' }))),
    ...listed.map((name) => ({ run: before.length + 1, name, conclusion: pending ? null : checks[name] === 'fail' ? 'failure' : 'success' })),
  ];
}

/** The workflow runs a case sets, each on its branch's newest commit. */
const runsOf = (s) => (s.runs || []).map((r) => ({ headSha: git('rev-parse', `origin/${r.headBranch}`), ...r }));

const restRun = (r) => ({ id: r.databaseId, name: r.name, head_branch: r.headBranch, head_sha: r.headSha, status: r.status, conclusion: r.conclusion, check_suite_id: r.databaseId });

/** What GitHub says of a commit: its check runs (the newest first), its workflow runs or its statuses. */
function commitApi(s, sha, what) {
  if (what === 'status') return { statuses: [] };
  // A release PR has the commit of the last PR merged into its branch.
  const pr = pullsOf(s).findLast((p) => headOf(p) === sha);
  const runs = runsOf(s).filter((r) => r.headSha === sha);
  const noPr = !pr || (pr.merged && runs.length);
  if (what === 'runs') return { workflow_runs: noPr ? runs.map(restRun) : [...(s.earlier_runs || []), {}].map((_, i) => ({ id: i + 1, name: 'CI', event: 'pull_request', check_suite_id: i + 1 })) };
  if (noPr) return { check_runs: runs.map((r) => ({ id: r.databaseId, name: 'check', status: r.status, conclusion: r.conclusion, started_at: '2026-12-24T09:00:00Z', check_suite: { id: r.databaseId }, html_url: jobUrl(r.databaseId) })) };
  return { check_runs: checksOf(s, pr).map(({ run, name, conclusion }, i) => ({
    id: i + 1, name, status: conclusion ? 'completed' : 'in_progress', conclusion, started_at: `2026-12-24T10:0${run}:00Z`, check_suite: { id: run }, html_url: jobUrl(run),
  })).reverse() };
}

function api(s, call) {
  const { target, method, input } = call;
  if (target === 'graphql') return fail(s.cloud ? CLOUD_REFUSAL : 'fake gh: no GraphQL here; use the REST calls');
  const [at, search = ''] = target.replace(/^\/?repos\/[^/?]+\/[^/?]+/, '').split('?');
  const query = queryOf(search, call);
  if (at === '') return { full_name: 'acme/shop', name: 'shop', visibility: s.public ? 'public' : 'private', private: !s.public, default_branch: 'main', html_url: 'https://github.com/acme/shop' };
  if (at === '/pulls' && method === 'POST') return restPull(create(s, input));
  if (at === '/pulls') {
    const state = query.get('state') || 'open';
    const head = (query.get('head') || '').split(':').pop();
    const listed = pullsOf(s).filter((p) => (state === 'all' || (state === 'closed') === !!p.merged) && (!head || p.head === head) && (!query.get('base') || p.base === query.get('base')));
    return pageOf(listed.map(restPull).reverse(), query, call);
  }
  const one = at.match(/^\/pulls\/(\d+)(?:\/ccr\/(convert_to_draft|ready_for_review))?$/);
  if (one) {
    const pr = find(s, one[1]);
    if (one[2]) pr.draft = one[2] === 'convert_to_draft';
    else if (method === 'PATCH') change(pr, input);
    return restPull(pr);
  }
  const commit = at.match(/^\/commits\/([0-9a-f]{40})\/(check-runs|status)$/);
  if (commit) return commitApi(s, commit[1], commit[2]);
  if (at === '/actions/runs' && query.has('head_sha')) return commitApi(s, query.get('head_sha'), 'runs');
  if (at === '/actions/runs') return { workflow_runs: runsOf(s).filter((r) => !query.get('branch') || r.headBranch === query.get('branch')).map(restRun) };
  if (method === 'POST' && /^\/actions\/runs\/\d+\/rerun(-failed-jobs)?$/.test(at)) {
    s.ci.pop();
    return {};
  }
  const issue = at.match(/^\/issues\/(\d+)$/);
  if (issue && s.issues && s.issues[issue[1]]) return { number: Number(issue[1]), state: 'open', ...s.issues[issue[1]] };
  if (at.startsWith('/security-advisories/')) return advisories(s, at, { method, input });
  if (at.startsWith('/rules/branches/')) return s.required.length ? [{ type: 'required_status_checks', parameters: { required_status_checks: s.required.map((context) => ({ context })) } }] : [];
  if (at.startsWith('/branches/')) return { protection: { enabled: false } };
  if (at === '/contents/.github/CODEOWNERS') return { content: Buffer.from(s.codeowners).toString('base64') };
  const commented = at.match(/^\/(issues|pulls)\/(\d+)\/comments/);
  if (commented && commented[1] === 'pulls') return [];
  if (commented) {
    const pr = find(s, commented[2]);
    if (method === 'POST') say(s, pr, 'User', 'owner', input.body);
    const said = commentsOf(s, pr).map((c) => ({ node_id: c.id, html_url: c.url, user: { login: c.author.login + (c.author.__typename === 'Bot' ? '[bot]' : ''), type: c.author.__typename }, body: c.body, created_at: c.createdAt, updated_at: c.lastEditedAt || c.createdAt }));
    return method === 'POST' ? said.pop() : said;
  }
  return fail(`gh: Not Found (HTTP 404)`);
}

function run(s, args) {
  const { flags, words: [group, verb, arg] } = parse(args);
  const body = () => (flags['body-file'] ? readFile(flags['body-file']) : flags.body);
  const command = `${group} ${verb}`;
  if (group === 'api') {
    const call = parseApi(args.slice(1));
    return jq(api(s, call), call.jq);
  }
  if (s.cloud && ['pr', 'issue', 'repo', 'label'].includes(group)) fail(CLOUD_REFUSAL);
  switch (command) {
    case 'auth status': return 'Logged in to github.com as owner';
    case 'repo view': return show({ nameWithOwner: 'acme/shop', name: 'shop', visibility: s.public ? 'PUBLIC' : 'PRIVATE', isPrivate: !s.public, defaultBranchRef: { name: 'main' }, url: 'https://github.com/acme/shop' }, flags);
    case 'pr create': return urlOf(create(s, { ...flags, body: body() }));
    case 'pr list': {
      const states = { open: ['OPEN'], closed: ['MERGED'], merged: ['MERGED'], all: ['OPEN', 'MERGED'] }[flags.state || 'open'];
      const listed = pullsOf(s).map((p) => pull(s, p)).filter((p) => states.includes(p.state) && (!flags.head || p.head === flags.head) && (!flags.base || p.base === flags.base));
      return show(listed.reverse(), flags);
    }
    case 'pr view': return show(pull(s, find(s, arg)), flags);
    case 'pr edit': {
      const pr = find(s, arg);
      change(pr, { title: flags.title, body: body() });
      return urlOf(pr);
    }
    case 'pr ready': find(s, arg).draft = !!flags.undo; return '';
    case 'pr comment': {
      const pr = find(s, arg);
      say(s, pr, 'User', 'owner', body());
      return urlOf(pr);
    }
    case 'pr checks': {
      const newest = new Map(checksOf(s, find(s, arg)).map((c) => [c.name, c]));
      const rows = [...newest.values()].map(({ run, name, conclusion }) => ({
        name, workflow: 'CI', bucket: { success: 'pass', failure: 'fail', cancelled: 'cancel' }[conclusion] || 'pending', state: conclusion ? 'COMPLETED' : 'PENDING', link: jobUrl(run),
      }));
      if (flags.json) return show(rows, flags);
      return rows.map((r) => `${r.name}\t${r.bucket}\t0\t${r.link}`).join('\n');
    }
    case 'run rerun': s.ci.pop(); return '';
    case 'run list': return show(runsOf(s), flags);
    case 'issue list': return '[]';
    case 'issue view': {
      const issue = (s.issues || {})[String(arg).replace('#', '')];
      if (!issue) fail(`GraphQL: Could not resolve to an issue or pull request with the number of ${arg}.`);
      return show({ number: Number(String(arg).replace('#', '')), state: 'OPEN', url: `https://github.com/acme/shop/issues/${arg}`, comments: [], labels: [], ...issue }, flags);
    }
    case 'label create': return '';
    default: return fail(`fake gh: "gh ${args.join(' ')}" is not supported here`);
  }
}

function main([stateFile, ...args]) {
  const s = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  for (const [k, v] of Object.entries({ comments: [], log: [], pr: null, later_prs: [], reports: [], required: ['check', 'pr-body', 'review'], codeowners: '* @owner\n' })) if (s[k] === undefined) s[k] = v;
  note(s, `gh ${args.join(' ')}`.slice(0, 300));
  let code = 0;
  try {
    const out = run(s, args);
    if (out) console.log(out);
  } catch (err) {
    console.error(err.expected ? err.message : `fake gh failed: ${err.stack}`);
    code = 1;
  }
  fs.writeFileSync(stateFile, `${JSON.stringify(s, null, 2)}\n`);
  return code;
}

if (require.main === module) {
  if (process.argv[2] === 'install') install(process.argv[3], process.argv[4]);
  else process.exitCode = main(process.argv.slice(2));
}

module.exports = { install, parseApi, jq, queryOf, pageOf };
