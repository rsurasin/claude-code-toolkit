'use strict';

/**
 * What the CI scripts accept from outside: the one rule for whose comment
 * counts, and the one cleaner for text the PR author, a commenter or the
 * reviewer wrote. Every such comment and string goes through here once, on
 * entry (review-round.js), so the code after it can use both as they are.
 */

const TEXT_LIMIT = 1000;

/** A GitHub login compared case-insensitively, with any `[bot]` suffix dropped. */
function normalizeLogin(login) {
  return String(login || '').trim().replace(/^@/, '').replace(/\[bot\]$/i, '').toLowerCase();
}

const loginOf = (comment) => normalizeLogin(comment.author && comment.author.login);

/**
 * Why a comment doesn't count: `'author'` when it isn't by one of `logins`
 * on an account of `type` (`'User'` or `'Bot'`), `'edited'` when it was
 * changed after it was posted, `null` when it counts. Comments come from
 * GraphQL as `{ author: { __typename, login } | null, body, createdAt,
 * lastEditedAt }`. A login alone doesn't name an account there, because
 * GraphQL drops an App's `[bot]` suffix, so the type is always checked too.
 */
function distrust(comment, { type, logins }) {
  const { author } = comment;
  if (!author || author.__typename !== type || !logins.has(loginOf(comment))) return 'author';
  return comment.lastEditedAt === null ? null : 'edited';
}

/**
 * Text as it may stand inside one line of a Markdown comment: one line, at
 * most `limit` characters, and unable to open an HTML tag or comment, a link
 * or image, a code span that runs on, or a block, or to mention an account.
 * Code spans keep their text as written, so `a < b` in one reads as it should.
 */
function cleanText(text, limit = TEXT_LIMIT) {
  let s = String(text === null || text === undefined ? '' : text).replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim();
  if (s.length > limit) s = `${s.slice(0, limit - 1)}…`;
  // A code span is closed by the next backtick run of the same length. Any
  // other run is written as an entity, which can't pair with a later one.
  const parts = s.split(/(`+)/);
  let out = '';
  for (let i = 0; i < parts.length; i++) {
    if (i % 2 === 0) {
      // A backslash before a backtick would escape it and shift the pairs.
      const beforeRun = i + 1 < parts.length;
      // GitHub finds mentions after it decodes entities, so only a
      // character between the @ and the name stops one, and an entity that
      // could be an @ is shown as written. Those written here stay, so text
      // cleaned twice reads the same.
      out += parts[i].replace(/&(?!(?:#9[126]|lt|amp);)(?=#?\w)/g, '&amp;').replace(/\\(?=[<[])/g, '&#92;').replace(/</g, '&lt;').replace(/\[/g, '&#91;').replace(/(^|[^A-Za-z0-9])@(?=[A-Za-z0-9])/g, '$1@\u200b').replace(/\\+$/, (m) => (beforeRun ? '&#92;'.repeat(m.length) : m));
      continue;
    }
    const close = parts.indexOf(parts[i], i + 1);
    if (close === -1) {
      out += '&#96;'.repeat(parts[i].length);
      continue;
    }
    out += parts.slice(i, close + 1).join('');
    i = close;
  }
  // A heading, quote, fence, rule or list marker at the start would open a
  // block where the text starts a list item.
  return out
    .replace(/^(?=#{1,6}(?:\s|$)|>|~{3}|[-+*](?:\s|$)|([-_*])(?:\s*\1){2,}\s*$)/, '\\')
    .replace(/^(\d{1,9})(?=[.)](?:\s|$))/, '$1\\');
}

/** A path as a code span: file names can hold backticks and line breaks too. */
function codeSpan(text, limit = 300) {
  const s = String(text).replace(/[\s\u0000-\u001f\u007f]+/g, ' ').replace(/`/g, "'").trim();
  return `\`${s.length > limit ? `…${s.slice(1 - limit)}` : s}\``;
}

module.exports = { TEXT_LIMIT, normalizeLogin, loginOf, distrust, cleanText, codeSpan };
