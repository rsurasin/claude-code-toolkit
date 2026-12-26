'use strict';

/**
 * The one comment a person follows across rounds: a `## Round N` section
 * per round with its new findings, earlier ones struck through once a round
 * reports them resolved, and the session record under each. The App edits it
 * every round, so nothing is ever read back from it but its own text to add
 * to: the state is in the round comments (publish.js), which are never
 * edited. No network here.
 */

const { distrust, normalizeLogin } = require('./untrusted');
const { COMMENT_LIMIT } = require('./publish');

const OVERVIEW_MARKER = '<!-- agentic-loop-toolkit:review-overview -->';
const RECORD_CUT = '_Session record cut to make room._';

/** The App's latest overview comment, edited or not, or null. */
function findOverview(comments, botLogin) {
  const logins = new Set([normalizeLogin(botLogin)]);
  return comments.filter((c) => c.body.startsWith(OVERVIEW_MARKER) && distrust(c, { type: 'Bot', logins }) !== 'author').pop() || null;
}

/** Strikes a resolved finding's line, wherever an earlier round listed it. */
function strike(body, id, round) {
  return body.split('\n').map((line) => (line.startsWith(`- **${id}** `) ? `- ~~${line.slice(2)}~~ resolved in round ${round}` : line)).join('\n');
}

/** Drops session records, oldest first, until `body` fits in `room`. */
function dropRecords(body, room) {
  let out = body;
  while (out.length > room) {
    // Up to the fence's own end: what the session ran can hold a </details>.
    const next = out.replace(/<details><summary>What the session ran<\/summary>\n\n(`{3,})text\n[\s\S]*?\n\1\n\n<\/details>/, RECORD_CUT);
    if (next === out) break;
    out = next;
  }
  return out;
}

/**
 * The comment after this round: `{ body, create }`. `previous` is the
 * comment so far (null on round 1), `result` review-round.js's, `url` the
 * round comment's, `record` the session record ('' when no model ran). When
 * even the oldest records can't make room, a new comment starts.
 */
function renderOverview({ previous, result, sha, url, record }, limit = COMMENT_LIMIT) {
  const { findings, resolved, still_open: open, needs } = result.overview;
  const section = [
    `## Round ${result.round} (\`${sha.slice(0, 7)}\`)`,
    '',
    `**Status:** \`${result.status}\` · **Risk:** ${result.risk.label} · [details](${url})`,
    '',
    ...(findings.length ? findings.map((f) => f.line) : ['- no new findings']),
    '',
    `Still open from earlier rounds: ${open.join(', ') || 'none'}`,
    '',
    `Needs human review: ${needs.join('; ') || 'nothing beyond a normal review'}`,
    ...(record ? ['', record.trim()] : []),
  ].join('\n');
  const fresh = (text) => `${OVERVIEW_MARKER}\n${text}`;
  const fit = (text) => {
    const body = dropRecords(text, limit);
    return body.length > limit ? `${body.slice(0, limit - 80)}…\n\n_Cut to fit GitHub's comment limit; see the round comment._` : body;
  };
  if (previous) {
    const struck = resolved.reduce((body, id) => strike(body, id, result.round), previous);
    const body = dropRecords(`${struck}\n\n${section}`, limit);
    if (body.length <= limit) return { body, create: false };
  }
  return { body: fit(fresh(section)), create: true };
}

module.exports = { OVERVIEW_MARKER, findOverview, renderOverview };
