#!/usr/bin/env node
'use strict';

/**
 * The `pr-body` job: the PR body holds no secret and no trace of the
 * author's working notes, fills in every section of the repo's PR template,
 * and since round 1 it only grew, by dated entries under
 * `## Scope changes`. The body is the review's scope, so an edit above them
 * would change what the PR is judged against. Reads the body as it is now, so
 * a re-run after a fix passes.
 *
 * The sections are checked only before round 1: after it a missing one could
 * no longer be added. The review doesn't start on a body that fails
 * (ci-review.js prepare).
 *
 * Dependabot's own body passes unread: it is a new version's release notes,
 * and the check of its PRs (pins.js) doesn't use it.
 */

const fs = require('node:fs');
const { client } = require('./github');
const pub = require('./publish');
const { isDependabot } = require('./pins');
const { scanForSecrets } = require('./secrets');

const NOTES_RE = /\.claude\/dev(?:\/|(?=$|[\s"'`),.:;!?\]}]))/;
const TEMPLATE_PATHS = ['.github/pull_request_template.md', '.github/PULL_REQUEST_TEMPLATE.md'];

/**
 * The `## ` sections of a Markdown text: heading → its text, without HTML
 * comments. A heading or a comment inside a code fence is only text.
 */
function sectionsOf(markdown) {
  const sections = new Map();
  let current = null;
  let fence = null;
  let inComment = false;
  for (const raw of markdown.split(/\r?\n/)) {
    let line = raw;
    if (!fence) {
      if (inComment) {
        const end = line.indexOf('-->');
        if (end < 0) continue;
        line = line.slice(end + 3);
        inComment = false;
      }
      line = line.replace(/<!--[\s\S]*?-->/g, '');
      const open = line.indexOf('<!--');
      // In a code span it is text, not a comment that hides what follows.
      if (open >= 0 && line.slice(0, open).split('`').length % 2 === 1) {
        inComment = true;
        line = line.slice(0, open);
      }
    }
    const mark = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (mark && !fence) fence = mark[1];
    else if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2].trim()) fence = null;
    const heading = !fence && line.match(/^## +(.+?)\s*#*\s*$/);
    if (heading) {
      current = heading[1].toLowerCase();
      sections.set(current, { title: heading[1], text: '' });
    } else if (current) sections.get(current).text += `${line}\n`;
  }
  return sections;
}

/** The template's sections the body leaves out, or leaves as the template has them. */
function sectionErrors(body, template) {
  const flat = (s) => s.text.replace(/\s+/g, ' ').trim();
  const has = sectionsOf(body);
  return [...sectionsOf(template)].flatMap(([key, section]) => {
    if (!has.has(key)) return [`the PR template's "## ${section.title}" section is missing`];
    const text = flat(has.get(key));
    return !text || text === flat(section) ? [`"## ${section.title}" is not filled in`] : [];
  });
}

/**
 * Everything wrong with the body. `rounds` are the trusted review rounds,
 * `template` the base branch's PR template (none when the repo has none), and
 * `repoDir` a local checkout whose .env values must not be in the body.
 */
function bodyErrors(body, { rounds, stateErrors = [], template = null, repoDir = null }) {
  // The hidden data is encoded, and the review shows it decoded.
  const { data, error } = pub.readAuthorData(body);
  const text = [body, data.runtime_ran, data.one_way_reason].filter((t) => typeof t === 'string').join('\n');
  const errors = scanForSecrets(text, repoDir);
  text.split(/\r?\n/).forEach((line, i) => {
    if (NOTES_RE.test(line)) errors.push(`Dev-tasks leak (line ${i + 1}): a PR description carries zero trace of .claude/dev/`);
  });
  if (error) errors.push(error);
  // A scope that can't be read isn't an unchanged one.
  if (stateErrors.length) return [...errors, "the review rounds can't be read, so the body can't be compared with round 1's: see the review job"];
  const snapshot = rounds.length ? rounds[0].scope : null;
  if (!snapshot) return template ? [...errors, ...sectionErrors(body, template)] : errors;
  const { flags } = pub.scopeChanges({ ...snapshot, issue: null }, body, null);
  return [...errors, ...flags];
}

async function main(env = process.env) {
  try {
    const { pull_request: pr } = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
    if (isDependabot(pr)) {
      console.log("Dependabot wrote this PR's body: passed unread");
      return 0;
    }
    const { number } = pr;
    const gh = client({ token: env.GITHUB_TOKEN, repo: env.GITHUB_REPOSITORY, api: env.GITHUB_API_URL });
    const [pull, comments] = await Promise.all([gh.pull(number), gh.comments(number)]);
    const { rounds, errors: stateErrors } = pub.readRounds(comments.nodes, { botLogin: env.BOT_LOGIN });
    const template = rounds.length ? null : await gh.file(TEMPLATE_PATHS, pull.baseRefName);
    const errors = bodyErrors(pull.body || '', { rounds, stateErrors, template });
    for (const e of errors) console.log(`::error::${e}`);
    if (!errors.length) console.log('the PR body passed');
    return errors.length ? 1 : 0;
  } catch (err) {
    console.log(`::error::the PR body could not be checked: ${String(err.message).split('\n')[0]}`);
    return 1;
  }
}

if (require.main === module) main().then((code) => { process.exitCode = code; });

module.exports = { TEMPLATE_PATHS, sectionsOf, bodyErrors, main };
