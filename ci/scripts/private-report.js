'use strict';

/**
 * The security details CI withholds from a PR, as a private vulnerability
 * report: one report per PR, and one comment in it per review round. Only
 * the repo's admins and security managers and the review App can read it.
 *
 * The round's hidden state (publish.js) holds the report's ID and, for each
 * finding, the comment that last described it. So a comment is read back by
 * its ID, never found by listing: a read-only token gets an empty list from
 * GitHub, not an error. Only the App's own unedited comments count, since
 * the reviewer reads them. No network here: callers pass github.js's client.
 */

const { detailLines, openWithheld, whereSpan } = require('./publish');
const { scanForSecrets } = require('./secrets');
const { cleanText, distrust, normalizeLogin } = require('./untrusted');

const MARKER = 'agentic-loop-toolkit:private-report';
// GitHub allows 65,535 in a report; its limit for a comment isn't documented.
const LIMIT = 65000;
const RECORD_CUT = '_The session record is cut: it did not fit._';

const header = (data) => `<!-- ${MARKER} ${JSON.stringify(data)} -->`;

/** What the first line of a report or a comment says it is about, or null. */
function readHeader(text) {
  const m = String(text || '').split('\n')[0].trim().match(new RegExp(`^<!-- ${MARKER} (\\{.*\\}) -->$`));
  try {
    return m && JSON.parse(m[1]);
  } catch {
    return null;
  }
}

/** Written by the App, not edited since, and about this PR. */
const isOurs = (comment, { botLogin, pr }) =>
  distrust(comment, { type: 'Bot', logins: new Set([normalizeLogin(botLogin)]) }) === null && (readHeader(comment.body) || {}).pr === pr;

/** A new report. Its own text says nothing about a finding. */
function newReport(pr) {
  return {
    summary: `Claude review of PR #${pr}: withheld security findings`,
    description: [
      header({ pr }),
      `The CI review of PR #${pr} found a security problem and withheld its details there.`,
      '',
      'Each comment below holds what one review round withheld. Fix the findings on the PR, and close this report once they are resolved or accepted.',
    ].join('\n'),
  };
}

/** The App's own open report for this PR, from the repo's reports, or null. */
function findReport(reports, who) {
  const own = reports.find(({ author, description }) => isOurs({ author: author && { __typename: author.type, login: author.login }, body: description, lastEditedAt: null }, who));
  return own ? own.ghsa_id : null;
}

function findingSection(f) {
  return [
    `<!-- finding ${f.id} -->`,
    `### ${f.id} [${f.severity}] ${f.status}${whereSpan(f)}`,
    '',
    `**What:** ${f.what}`,
    ...(f.failure ? [`- **Failure:** ${f.failure}`] : []),
    ...(f.status === 'resolved' ? [`- **Fixed in:** ${f.fix_commit}`] : detailLines(f)),
    '',
  ].join('\n');
}

/**
 * One round's comment: `{ body, sent }`, `sent` being the findings it
 * describes. `findings` are clean (untrusted.js) and worst first, so when
 * they don't all fit the least severe are left out, after the record.
 */
function renderRound({ pr, round, headSha, findings, gaps, oneWayReason, record }, limit = LIMIT) {
  const top = `${header({ pr })}\n## Round ${round} of PR #${pr} (\`${headSha.slice(0, 7)}\`)\n\n`;
  const notes = [
    ...(oneWayReason ? [`- **One-way door:** ${cleanText(oneWayReason)}`] : []),
    ...gaps.map((g) => `- **Gap:** ${cleanText(g)}`),
  ];
  let body = top;
  const sent = [];
  for (const f of findings) {
    const section = findingSection(f);
    if (body.length + section.length > limit) continue;
    body += `${section}\n`;
    sent.push(f.id);
  }
  if (!findings.length) body += 'No security finding was reported in this round.\n\n';
  const add = (text, instead = '') => {
    if (body.length + text.length <= limit) body += text;
    else if (body.length + instead.length <= limit) body += instead;
  };
  if (notes.length) add(`<!-- notes -->\n### Also withheld\n\n${notes.join('\n')}\n\n`);
  if (record) add(`<!-- record -->\n${record}`, `<!-- record -->\n${RECORD_CUT}\n`);
  return { body, sent };
}

/** Each finding's text in a round's comment. No text in it can start a line, so none can forge a mark. */
function sectionsOf(body) {
  const sections = new Map();
  let id = null;
  for (const line of body.split(/\r?\n/)) {
    const mark = line.match(/^<!-- (?:finding (F\d+)|notes|record) -->$/);
    if (mark) {
      id = mark[1] || null;
      if (id) sections.set(id, []);
    } else if (id) sections.get(id).push(line);
  }
  return new Map([...sections].map(([k, lines]) => [k, lines.join('\n').trim()]));
}

/** A failed call in words fit for a public log: never GitHub's own message. */
const why = (err) => (err.status ? `GitHub answered ${err.status}` : 'GitHub could not be reached');

/**
 * Sends a round (review-round.js's `private_report` plan) to the PR's
 * report, opening it if there is none, and returns that input for the round's
 * second run. It never throws for GitHub: `failed` says why in fixed words.
 * A second run of a round sends its own comment, since its review is a new
 * one and an ID in it may mean another problem.
 */
async function send(github, { id: known, ...plan }, { pr, headSha, botLogin, record }) {
  const what = { ...plan, pr, headSha };
  // The record passed a scan of its own, or says that it didn't.
  if (scanForSecrets(renderRound({ ...what, record: '' }).body, null).length) return { id: known, failed: 'they hold what looks like a secret' };
  const { body, sent } = renderRound({ ...what, record });
  let id = known;
  try {
    // An earlier run may have opened one and died before its round was posted.
    id ||= findReport(await github.openReports(), { pr, botLogin }) || (await github.createReport(newReport(pr))).ghsa_id;
    const { id: comment } = await github.commentOnReport(id, body);
    return { id, comment, findings: sent };
  } catch (err) {
    return { id, failed: why(err) };
  }
}

/**
 * The state's `private_report` after a round that reviewed: the report's ID
 * and, for each finding, the comment that last described it, both kept from
 * the last round's. `now` is what came of sending. Null while there is no
 * report and no open finding to say so about.
 */
function nextState(stored, now, { anyOpen }) {
  const { id = null, sent = {} } = stored || {};
  if (!now) return stored ? { id, sent } : null;
  const next = {
    id: now.id || id,
    sent: { ...sent, ...Object.fromEntries((now.findings || []).map((f) => [f, now.comment])) },
    ...(now.failed ? { failed: now.failed } : {}),
  };
  return next.id || anyOpen ? next : null;
}

/** A round state's open findings whose details are withheld. */
const withheldIn = (round) => openWithheld(round.findings, { publicRepo: round.public_repo === true });

/**
 * What a round withheld, from its state: `{ details, problems }`, each by
 * finding ID, and both empty when that round kept no private report.
 */
async function readDetails(round, { github, botLogin, pr }, ids = withheldIn(round).map((f) => f.id)) {
  const details = {};
  const problems = {};
  if (!round.private_report) return { details, problems };
  const { id: report, sent } = round.private_report;
  const read = new Map();
  for (const id of ids) {
    const n = sent[id];
    if (!n) {
      problems[id] = 'it was not sent to a private report';
      continue;
    }
    if (!read.has(n)) {
      read.set(n, await github.reportComment(report, n).then(
        (c) => (isOurs(c, { botLogin, pr }) ? { sections: sectionsOf(c.body) } : { problem: "its comment in the private report was edited, or is not the review App's" }),
        (err) => ({ problem: `its comment in the private report can't be read: ${why(err)}` }),
      ));
    }
    const { sections, problem } = read.get(n);
    if (sections && sections.has(id)) details[id] = sections.get(id);
    else problems[id] = problem || 'its comment in the private report does not describe it';
  }
  return { details, problems };
}

module.exports = { newReport, findReport, renderRound, send, nextState, withheldIn, readDetails };
