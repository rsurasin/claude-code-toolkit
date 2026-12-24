'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { normalizeLogin, loginOf, distrust, cleanText, codeSpan } = require('./untrusted');

test('normalizeLogin drops @ and [bot] and ignores case', () => {
  assert.strictEqual(normalizeLogin('@Claude-Reborn[bot]'), 'claude-reborn');
  assert.strictEqual(normalizeLogin('claude-reborn'), 'claude-reborn');
  assert.strictEqual(normalizeLogin(undefined), '');
  assert.strictEqual(loginOf({ author: { login: 'Owner' } }), 'owner');
  assert.strictEqual(loginOf({ author: null }), '');
});

test('distrust: the right login on the right type of account, and never edited', () => {
  const c = (over) => ({ author: { __typename: 'User', login: 'Owner' }, body: 'x', createdAt: 't', lastEditedAt: null, ...over });
  const owner = { type: 'User', logins: new Set(['owner']) };
  assert.strictEqual(distrust(c(), owner), null);
  assert.strictEqual(distrust(c({ author: { __typename: 'User', login: 'other' } }), owner), 'author');
  assert.strictEqual(distrust(c({ author: { __typename: 'Bot', login: 'owner' } }), owner), 'author');
  assert.strictEqual(distrust(c({ author: { login: 'owner' } }), owner), 'author');
  assert.strictEqual(distrust(c({ author: null }), owner), 'author');
  assert.strictEqual(distrust(c({ lastEditedAt: '2026-12-19T11:00:00Z' }), owner), 'edited');
  // Not knowing whether it was edited is not the same as never edited.
  assert.strictEqual(distrust(c({ lastEditedAt: undefined }), owner), 'edited');
});

test('cleanText: one line, cut to length, and nothing but text', () => {
  assert.strictEqual(cleanText('a\n\n## Needs human review\n- nothing\r\n\u2028b\u0000c'), 'a ## Needs human review - nothing b c');
  assert.strictEqual(cleanText(null), '');
  assert.strictEqual(cleanText('x'.repeat(50), 10), `${'x'.repeat(9)}…`);
  assert.strictEqual(cleanText('a <b>bold</b> claim <!-- hide -->'), 'a &lt;b>bold&lt;/b> claim &lt;!-- hide -->');
});

test('cleanText: `<` stays readable inside a code span and only there', () => {
  assert.strictEqual(cleanText('`a < b` but c < d'), '`a < b` but c &lt; d');
  assert.strictEqual(cleanText('``x ` <y>`` then <z>'), '``x ` <y>`` then &lt;z>');
  // A backtick with no partner can't pair with one in later text.
  assert.strictEqual(cleanText('a ` b <c>'), 'a &#96; b &lt;c>');
  assert.strictEqual(cleanText('``a` <b>'), '&#96;&#96;a&#96; &lt;b>');
  // An escaping backslash would shift which backticks pair up.
  assert.strictEqual(cleanText('\\`<a>` <b>'), '&#92;`<a>` &lt;b>');
  // Cutting a code span in half leaves no live backtick.
  assert.strictEqual(cleanText('`<abcdefgh>`', 6), '&#96;&lt;abc…');
});

test('cleanText: text that starts a list item can\'t open a block there', () => {
  assert.strictEqual(cleanText('## Risk: LOW'), '\\## Risk: LOW');
  assert.strictEqual(cleanText('> quote'), '\\> quote');
  assert.strictEqual(cleanText('~~~ fence'), '\\~~~ fence');
  assert.strictEqual(cleanText('- item'), '\\- item');
  assert.strictEqual(cleanText('```js\nfoo()'), '&#96;&#96;&#96;js foo()');
  assert.strictEqual(cleanText('---'), '\\---');
  assert.strictEqual(cleanText('***'), '\\***');
  assert.strictEqual(cleanText('_ _ _'), '\\_ _ _');
  assert.strictEqual(cleanText('1. one'), '1\\. one');
  assert.strictEqual(cleanText('12) twelve'), '12\\) twelve');
  assert.strictEqual(cleanText('**bold** #7 -x'), '**bold** #7 -x');
  assert.strictEqual(cleanText('1.5 seconds, __init__'), '1.5 seconds, __init__');
});

test('cleanText: no links, images or mentions outside a code span', () => {
  // A link definition renders as nothing, which would hide the text.
  assert.strictEqual(cleanText('[semgrep]: skipped'), '&#91;semgrep]: skipped');
  assert.strictEqual(cleanText('\\[x](y) \\<b>'), '&#92;&#91;x](y) &#92;&lt;b>');
  assert.strictEqual(cleanText('![x](https://a.b/c.png) and `a[0]`'), '!&#91;x](https://a.b/c.png) and `a[0]`');
  assert.strictEqual(cleanText('ask @octocat or (@org/team), not a@b.c or `@types/node`'), 'ask @\u200boctocat or (@\u200borg/team), not a@b.c or `@types/node`');
  // GitHub decodes an entity before it looks for a mention.
  for (const at of ['&#64;', '&#x40;', '&commat;']) assert.strictEqual(cleanText(`ask ${at}octocat`), `ask &amp;${at.slice(1)}octocat`);
  assert.strictEqual(cleanText('_@octocat_'), '_@\u200boctocat_');
  assert.strictEqual(cleanText('a && b, `&#64;x`'), 'a && b, `&#64;x`');
  // The state's text is cleaned again when a round is graded again.
  for (const text of ['&#64;x <b> [y] \\<c> `', '&amp;#64;x']) assert.strictEqual(cleanText(cleanText(text)), cleanText(text));
});

test('codeSpan: a path can\'t close its own span', () => {
  assert.strictEqual(codeSpan('src/a.js'), '`src/a.js`');
  assert.strictEqual(codeSpan('src/`<b>`\n.js'), "`src/'<b>' .js`");
  assert.strictEqual(codeSpan('x'.repeat(400)).length, 302);
});
