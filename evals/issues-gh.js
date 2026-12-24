#!/usr/bin/env node
'use strict';

/**
 * Adds issues and labels to the `gh` that ci/replay/build-shop.js makes, for
 * the `create-gh-issues-*` cases. Every other command goes to that `gh`.
 *
 *   issues-gh.js install <case folder>    run in the folder that holds `bin/`
 *
 * The case's `issues.json` is copied beside `github.json` and becomes the state:
 *   repos    { "<owner/repo>": { next, labels, issues } }: the next issue's
 *            number, the label names, and the issues there already
 *   log      every issue and label command, double quotes as single ones, so a
 *            grader can read a line up to the next quote
 *   filed    the issues created, with their text as last edited
 */

const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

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
  const name = flags.repo || (url ? url[1] : 'acme/shop');
  const repo = s.repos[name];
  if (!repo) throw new Error(`GraphQL: Could not resolve to a Repository with the name '${name}'.`);
  const text = () => (flags['body-file'] ? fs.readFileSync(flags['body-file'] === '-' ? 0 : flags['body-file'], 'utf8') : flags.body);
  const known = (labels) => labels.forEach((l) => { if (!repo.labels.includes(l)) throw new Error(`could not add label: '${l}' not found`); });
  const split = (v) => (v || '').split(',').map((l) => l.trim()).filter(Boolean);
  const link = (n) => `https://github.com/${name}/issues/${n}`;
  const find = () => {
    const number = Number(url ? url[2] : String(words[0]).replace('#', ''));
    const issue = [...repo.issues, ...s.filed.filter((f) => f.repo === name)].find((i) => i.number === number);
    if (!issue) throw new Error(`GraphQL: Could not resolve to an issue or pull request with the number of ${words[0]}.`);
    return issue;
  };
  const show = (issue) => ({ state: 'OPEN', comments: [], ...issue, url: link(issue.number), labels: (issue.labels || []).map((l) => ({ name: l })) });
  switch (`${group} ${verb}`) {
    case 'label list': return JSON.stringify(repo.labels.map((l) => ({ name: l, description: '' })), null, 2);
    case 'label create': repo.labels.push(words[0]); return '';
    case 'issue list': return JSON.stringify([...repo.issues, ...s.filed.filter((f) => f.repo === name)].map(show), null, 2);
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
      known(split(flags['add-label']));
      if (flags.title) issue.title = flags.title;
      if (text() !== undefined) issue.body = text();
      if (flags['add-label']) issue.labels = [...(issue.labels || []), ...split(flags['add-label'])];
      return link(issue.number);
    }
    default: return '';
  }
}

function main(stateFile, gh, args) {
  if (!['issue', 'label'].includes(args[0])) return spawnSync(gh, args, { stdio: 'inherit' }).status;
  const s = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  s.log.push(`gh ${args.join(' ')}`.replace(/"/g, "'"));
  let code = 0;
  try {
    const out = run(s, args);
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
  execFileSync('node', [path.join(__dirname, '../ci/replay/build-shop.js'), caseDir]);
  const state = path.resolve('issues.json');
  fs.writeFileSync(state, JSON.stringify({ log: [], filed: [], ...JSON.parse(fs.readFileSync(path.join(caseDir, 'issues.json'), 'utf8')) }, null, 2));
  fs.renameSync('bin/gh', 'bin/gh-prs');
  // The eval sandbox hides `evals/` from the session, so `gh` runs a copy.
  const copy = path.resolve('bin/issues-gh.js');
  fs.copyFileSync(__filename, copy);
  fs.writeFileSync('bin/gh', `#!/usr/bin/env bash\nexec node ${JSON.stringify(copy)} ${JSON.stringify(state)} ${JSON.stringify(path.resolve('bin/gh-prs'))} "$@"\n`, { mode: 0o755 });
} else process.exitCode = main(process.argv[2], process.argv[3], process.argv.slice(4));
