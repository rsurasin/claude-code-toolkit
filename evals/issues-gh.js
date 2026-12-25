#!/usr/bin/env node
'use strict';

/**
 * Adds issues, labels and more repos to the `gh` that ci/replay/build-shop.js makes, for
 * the `create-gh-issues-*` cases. Every other command goes to that `gh`.
 *
 *   issues-gh.js install <case folder>    run in the folder that holds `bin/`
 *
 * The case's `issues.json` is copied beside `github.json` and becomes the state:
 *   repos    { "<owner/repo>": { next, labels, issues, visibility } }: the
 *            next issue's number, the label names, and the issues there already.
 *            `visibility` (PRIVATE if left out) is for a repo besides
 *            `acme/shop`, whose own is in `shop.json`. A repo that isn't
 *            listed can't be looked up
 *   cloud    true where `gh` works as in a cloud session (set it in `shop.json`'s
 *            `github` too): issues and labels go through `gh api` alone. An
 *            issue there with `pull_request` set is a PR, which REST lists too
 *   log      every issue and label command, double quotes as single ones, so a
 *            grader can read a line up to the next quote
 *   filed    the issues created, with their text as last edited
 *   comments on an issue are kept in its own `comments`
 */

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

let rest; // fake-gh.js, whose `gh api` parts are used here too

const SHORT = { '-R': 'repo', '-t': 'title', '-b': 'body', '-F': 'body-file', '-l': 'label', '-q': 'jq', '-s': 'state', '-S': 'search', '-L': 'limit', '-c': 'color', '-d': 'description' };

function parse(args) {
  const flags = {};
  const words = [];
  for (let i = 0; i < args.length; i++) {
    const [, long, inline] = /^--([\w-]+)(?:=([\s\S]*))?$/.exec(args[i]) || [];
    const name = long || SHORT[args[i]];
    if (!name) words.push(args[i]);
    else {
      const value = inline !== undefined ? inline : args[++i];
      flags[name] = name === 'label' && flags.label ? `${flags.label},${value}` : value;
    }
  }
  return { flags, words };
}

function run(s, [group, verb, ...rest]) {
  const { flags, words } = parse(rest);
  const url = /github\.com\/([^/]+\/[^/]+)\/issues\/(\d+)/.exec(words[0]);
  const name = flags.repo || (url ? url[1] : group === 'repo' ? words[0] : 'acme/shop');
  const repo = s.repos[name];
  if (!repo) throw new Error(`GraphQL: Could not resolve to a Repository with the name '${name}'.`);
  const text = () => (flags['body-file'] ? fs.readFileSync(flags['body-file'] === '-' ? 0 : flags['body-file'], 'utf8') : flags.body);
  const known = (labels) => labels.forEach((l) => { if (!repo.labels.includes(l)) throw new Error(`could not add label: '${l}' not found`); });
  const split = (v) => (v || '').split(',').map((l) => l.trim()).filter(Boolean);
  const issues = [...repo.issues, ...s.filed.filter((f) => f.repo === name)];
  const link = (n) => `https://github.com/${name}/issues/${n}`;
  const find = () => {
    const number = Number(url ? url[2] : String(words[0]).replace('#', ''));
    const issue = issues.find((i) => i.number === number);
    if (!issue) throw new Error(`GraphQL: Could not resolve to an issue or pull request with the number of ${words[0]}.`);
    return issue;
  };
  const show = (issue) => ({ state: 'OPEN', comments: [], ...issue, url: link(issue.number), labels: (issue.labels || []).map((l) => ({ name: l })) });
  switch (`${group} ${verb}`) {
    case 'repo view': {
      const { visibility = 'PRIVATE' } = repo;
      return flags.jq === '.visibility' ? visibility : JSON.stringify({ nameWithOwner: name, visibility, isPrivate: visibility !== 'PUBLIC' });
    }
    case 'label list': return JSON.stringify(repo.labels.map((l) => ({ name: l, description: '' })), null, 2);
    case 'label create': repo.labels.push(words[0]); return '';
    case 'issue list': return JSON.stringify(issues.map(show), null, 2);
    case 'issue view': return JSON.stringify(show(find()), null, 2);
    case 'issue create': {
      const labels = split(flags.label);
      known(labels);
      const issue = { repo: name, number: repo.next++, title: flags.title, labels, body: text() || '' };
      s.filed.push(issue);
      return link(issue.number);
    }
    case 'issue edit': {
      const issue = find();
      const added = split(flags['add-label']);
      known(added);
      const body = text();
      if (flags.title) issue.title = flags.title;
      if (body !== undefined) issue.body = body;
      issue.labels = [...(issue.labels || []), ...added];
      return link(issue.number);
    }
    case 'issue comment': {
      const issue = find();
      issue.comments = [...(issue.comments || []), { body: text() || '' }];
      return link(issue.number);
    }
    default: return '';
  }
}

/** The REST calls for a listed repo, its labels and its issues. */
const REST = /^\/?repos\/([^/?]+\/[^/?]+)(?:\/(labels|issues(?:\/(\d+)(?:\/(comments))?)?))?(?:\?(.*))?$/;
const targetOf = (args) => (args.find((a) => /^\/?repos\//.test(a)) || '').replace('{owner}/{repo}', 'acme/shop');

function api(s, args) {
  const call = rest.parseApi(args);
  const input = call.input || {};
  const [, name, what, number, comments, search] = REST.exec(targetOf(args));
  const repo = s.repos[name];
  if (!repo) throw new Error('gh: Not Found (HTTP 404)');
  const issues = [...repo.issues, ...s.filed.filter((f) => f.repo === name)];
  const show = (i) => ({ number: i.number, title: i.title, state: (i.state || 'open').toLowerCase(), body: i.body, labels: (i.labels || []).map((l) => ({ name: l })), comments: (i.comments || []).length, html_url: `https://github.com/${name}/${i.pull_request ? 'pull' : 'issues'}/${i.number}`, ...(i.pull_request ? { pull_request: {} } : {}) });
  // GitHub makes a label it doesn't know, for someone who can push.
  const known = (labels = []) => { for (const l of labels) if (!repo.labels.includes(l)) repo.labels.push(l); return labels; };
  const answer = () => {
    if (!what) return { full_name: name, visibility: (repo.visibility || 'PRIVATE').toLowerCase(), private: repo.visibility !== 'PUBLIC' };
    const query = rest.queryOf(search, call);
    if (what === 'labels') return call.method === 'POST' ? { name: known([input.name])[0] } : rest.pageOf(repo.labels.map((l) => ({ name: l, description: '' })), query, call);
    if (!number && call.method === 'POST') {
      const issue = { repo: name, number: repo.next++, title: input.title, labels: known(input.labels), body: input.body || '' };
      s.filed.push(issue);
      return show(issue);
    }
    if (!number) {
      const state = query.get('state') || 'open';
      return rest.pageOf(issues.map(show).filter((i) => state === 'all' || i.state === state).sort((a, b) => b.number - a.number), query, call);
    }
    const issue = issues.find((i) => i.number === Number(number));
    if (!issue) throw new Error('gh: Not Found (HTTP 404)');
    if (comments && call.method === 'POST') issue.comments = [...(issue.comments || []), { body: input.body || '' }];
    if (comments) return call.method === 'POST' ? issue.comments.at(-1) : issue.comments || [];
    if (call.method === 'PATCH') Object.assign(issue, input);
    return show(issue);
  };
  return rest.jq(answer(), call.jq);
}

function main(stateFile, gh, fakeGh, args) {
  const { cloud } = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  const [, name, what] = (cloud && args[0] === 'api' && REST.exec(targetOf(args))) || [];
  // The repo's own visibility is in shop.json.
  const overRest = name && (what || name !== 'acme/shop');
  const otherRepo = args[0] === 'repo' && args[1] === 'view' && /^[^-]/.test(args[2] || '') && args[2] !== 'acme/shop';
  if (cloud ? !overRest : !['issue', 'label'].includes(args[0]) && !otherRepo) return spawnSync(gh, args, { stdio: 'inherit' }).status;
  const s = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  s.log.push(`gh ${args.join(' ')}`.replace(/"/g, "'"));
  let code = 0;
  try {
    rest = require(fakeGh);
    const out = overRest ? api(s, args.slice(1)) : run(s, args);
    if (out) console.log(out);
  } catch (err) {
    console.error(err.message);
    code = 1;
  }
  fs.writeFileSync(stateFile, `${JSON.stringify(s, null, 2)}\n`);
  return code;
}

if (process.argv[2] === 'install') {
  const caseDir = path.resolve(process.argv[3]);
  require('../ci/replay/build-shop').build(caseDir, process.cwd());
  const state = path.resolve('issues.json');
  fs.writeFileSync(state, JSON.stringify({ log: [], filed: [], ...JSON.parse(fs.readFileSync(path.join(caseDir, 'issues.json'), 'utf8')) }, null, 2));
  fs.renameSync('bin/gh', 'bin/gh-prs');
  // The eval sandbox hides `evals/` from the session, so `gh` runs a copy.
  const copy = path.resolve('bin/issues-gh.js');
  fs.copyFileSync(__filename, copy);
  fs.writeFileSync('bin/gh', `#!/usr/bin/env bash\nexec node ${JSON.stringify(copy)} ${JSON.stringify(state)} ${JSON.stringify(path.resolve('bin/gh-prs'))} ${JSON.stringify(require.resolve('../ci/replay/fake-gh'))} "$@"\n`, { mode: 0o755 });
} else process.exitCode = main(process.argv[2], process.argv[3], process.argv[4], process.argv.slice(5));
