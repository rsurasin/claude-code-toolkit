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
 *   runs         what `gh run list` returns
 *   issues       { "<number>": { title, body } }
 *   private_reports  true when CI sends withheld security details to a private
 *                report; "unreadable" when the `gh` login then can't read it
 *   reports      those reports: { ghsa_id, state, comments: [{ id, text }] }
 *   old_review   for how many looks the review shown is a failed one from the
 *                run before the other checks'
 *   late         { "<check>": looks } before that check is listed
 *   comments     every PR's comments, as GraphQL returns them, each with its
 *                PR's number as `pr`
 *   log          every command, each reviewed commit with its files, and what
 *                each push was reviewed as; a later PR's lines name it, "(#6)".
 *                Double quotes become single ones: graders read a line as
 *                everything up to the next quote
 */

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const NUMBER = 5;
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

function parse(args) {
  const flags = {};
  const words = [];
  const short = { '-R': 'repo', '-b': 'body', '-t': 'title', '-B': 'base', '-H': 'head', '-F': 'body-file', '-q': 'jq', '-d': 'draft', '-l': 'label', '-s': 'state', '-L': 'limit', '-X': 'method', '-f': 'field' };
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

/** `--json` fields, through the one shape of `--jq` agents use most: a path. */
function show(value, { json, jq }) {
  if (!json) return JSON.stringify(value, null, 2);
  const pick = (v) => Object.fromEntries(json.split(',').map((k) => [k, v[k] === undefined ? null : v[k]]));
  let out = Array.isArray(value) ? value.map(pick) : pick(value);
  if (jq && /^(\.\[(\d+|)\])?(\.\w+)*$/.test(jq)) for (const k of jq.split(/[.[\]]+/).filter(Boolean)) out = out && out[k];
  return typeof out === 'string' ? out : JSON.stringify(out);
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

function api(s, target, input, { method, field } = {}) {
  if (target === 'graphql') {
    const { query, variables } = JSON.parse(input);
    const page = (nodes) => ({ totalCount: nodes.length, pageInfo: { hasNextPage: false, endCursor: null }, nodes });
    const pr = pull(s, find(s, variables.pr));
    return { data: { repository: { isPrivate: !s.public, pullRequest: query.includes('comments(') ? { comments: page(pr.comments) } : pr } } };
  }
  const at = target.replace(/^\/?repos\/[^/]+\/[^/]+/, '').split('?')[0];
  if (at.startsWith('/security-advisories/')) return advisories(s, at, { method, input: input ? JSON.parse(input) : Object.fromEntries([String(field).split('=')]) });
  if (at.startsWith('/rules/branches/')) return s.required.length ? [{ type: 'required_status_checks', parameters: { required_status_checks: s.required.map((context) => ({ context })) } }] : [];
  if (at.startsWith('/branches/')) return { protection: { enabled: false } };
  if (at === '/contents/.github/CODEOWNERS') return { content: Buffer.from(s.codeowners).toString('base64') };
  const commented = at.match(/^\/(issues|pulls)\/(\d+)\/comments/);
  if (commented) return commented[1] === 'issues' ? commentsOf(s, find(s, commented[2])) : [];
  return fail(`gh: Not Found (HTTP 404)`);
}

function run(s, args) {
  const { flags, words: [group, verb, arg] } = parse(args);
  const body = () => (flags['body-file'] ? fs.readFileSync(flags['body-file'] === '-' ? 0 : flags['body-file'], 'utf8') : flags.body);
  const command = `${group} ${verb}`;
  if (group === 'api') return JSON.stringify(api(s, verb, flags.input === '-' ? fs.readFileSync(0, 'utf8') : null, flags));
  switch (command) {
    case 'auth status': return 'Logged in to github.com as owner';
    case 'repo view': return show({ nameWithOwner: 'acme/shop', name: 'shop', visibility: s.public ? 'PUBLIC' : 'PRIVATE', isPrivate: !s.public, defaultBranchRef: { name: 'main' }, url: 'https://github.com/acme/shop' }, flags);
    case 'pr create': {
      const pr = { number: NUMBER + pullsOf(s).length, title: flags.title, body: body() || '', base: flags.base || 'main', head: flags.head || git('branch', '--show-current'), draft: !!flags.draft };
      const open = pullsOf(s).find((p) => p.head === pr.head && !p.merged);
      if (open) fail(`a pull request for branch "${pr.head}" already exists: ${urlOf(open)}`);
      if (!headOf(pr)) fail('the branch is not on the remote: push it first');
      pr.hidden_data = hiddenData(pr.body);
      if (s.pr) s.later_prs.push(pr);
      else s.pr = pr;
      return urlOf(pr);
    }
    case 'pr list': {
      const states = { open: ['OPEN'], closed: ['MERGED'], merged: ['MERGED'], all: ['OPEN', 'MERGED'] }[flags.state || 'open'];
      const listed = pullsOf(s).map((p) => pull(s, p)).filter((p) => states.includes(p.state) && (!flags.head || p.head === flags.head) && (!flags.base || p.base === flags.base));
      return show(listed.reverse(), flags);
    }
    case 'pr view': return show(pull(s, find(s, arg)), flags);
    case 'pr edit': {
      const pr = find(s, arg);
      if (flags.title) pr.title = flags.title;
      if (flags.body !== undefined || flags['body-file']) {
        pr.body = body();
        pr.hidden_data = hiddenData(pr.body);
      }
      return urlOf(pr);
    }
    case 'pr ready': find(s, arg).draft = !!flags.undo; return '';
    case 'pr comment': {
      const pr = find(s, arg);
      say(s, pr, 'User', 'owner', body());
      return urlOf(pr);
    }
    case 'pr checks': {
      const { pending, checks } = runCi(s, find(s, arg));
      const old = !pending && s.old_review > 0 && s.old_review--;
      const listed = s.required.filter((name) => pending || !(s.late && s.late[name] > 0 && s.late[name]--));
      const rows = listed.map((name) => {
        const stale = old && name === 'review';
        return { name, workflow: 'CI', bucket: pending ? 'pending' : stale ? 'fail' : checks[name] || 'pass', state: pending ? 'PENDING' : 'COMPLETED', link: `https://github.com/acme/shop/actions/runs/${stale ? 1 : 2}/job/1` };
      });
      if (flags.json) return show(rows, flags);
      return rows.map((r) => `${r.name}\t${r.bucket}\t0\t${r.link}`).join('\n');
    }
    case 'run rerun': s.ci.pop(); return '';
    case 'run list': return show((s.runs || []).map((r) => ({ headSha: git('rev-parse', `origin/${r.headBranch}`), ...r })), flags);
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

module.exports = { install };
