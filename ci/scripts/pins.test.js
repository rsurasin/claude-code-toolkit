'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { checkPins, checkTags } = require('./pins');

const ROOT = path.join(__dirname, '..', '..');
const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const line = (over = {}) => {
  const { pre = '        uses: ', action = 'actions/checkout', sha = A, comment = ' # v4.4.0', eol = '' } = over;
  return `${pre}${action}@${sha}${comment}${eol}`;
};
const NEW = { sha: B, comment: ' # v7.0.1' };
const pinErrors = (...args) => checkPins(...args).errors;
const entry = (path) => ({ path, srcMode: '100644', dstMode: '100644' });
const check = (before, after, file = '.github/workflows/ci.yml') => pinErrors([entry(file)], () => [`on: push\n${before}\n`, `on: push\n${after}\n`]);

test('a moved pin passes, in each form a pin is written', () => {
  for (const form of [{}, { pre: '      - uses: ' }, { action: 'github/codeql-action/init' }, { eol: '\r' }]) {
    assert.deepStrictEqual(check(line(form), line({ ...form, ...NEW })), [], JSON.stringify(form));
  }
  assert.deepStrictEqual(check(line({ comment: '' }), line(NEW)), [], 'a label is added');
  assert.deepStrictEqual(check(line(), line(NEW), 'ci/action.yaml'), []);
});

test("every pin in this repo's own files can be moved", () => {
  const files = ['.github/workflows/ci.yml', 'ci/action.yml', 'templates/ci.yml'];
  const read = (file) => {
    const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
    const moved = text.replace(/@[0-9a-f]{40} # v[\d.]+/g, `@${B} # v99.0.0`);
    assert.notStrictEqual(moved, text, file);
    // A pin that isn't by SHA is the placeholder or a local action.
    for (const [, ref] of moved.matchAll(/^ *(?:- )?uses: (\S+)/gm)) assert.match(ref, new RegExp(`^\\./|@${B}$|@<TOOLKIT_SHA>$`), file);
    return [text, moved];
  };
  const { errors, moved } = checkPins(files.map((f) => entry(f)), read);
  assert.deepStrictEqual(errors, []);
  // The notice about a new reviewer looks for this one.
  assert.ok(moved.some((m) => m.path === 'ci/action.yml' && m.action === 'anthropics/claude-code-action' && m.from !== B && m.to === B));
});

test('any other change to a line fails', () => {
  const cases = {
    'another action': { ...NEW, action: 'evil/checkout' },
    'a tag, not a SHA': { sha: 'v7', comment: '' },
    'a short SHA': { ...NEW, sha: 'b'.repeat(39) },
    'another indentation': { ...NEW, pre: '          uses: ' },
    'a key before it': { ...NEW, pre: '      - run: x; uses: ' },
    'a new label on the old SHA': { comment: ' # v7.0.1' },
    'words in the comment': { sha: B, comment: ' # v7.0.1 and more' },
    'another line ending': { ...NEW, eol: '\r' },
  };
  for (const [what, over] of Object.entries(cases)) assert.deepStrictEqual(check(line(), line(over)), [".github/workflows/ci.yml:2 changes more than an action's SHA and its version comment"], what);
  assert.strictEqual(check('        run: a', '        run: b').length, 1);
  assert.strictEqual(check('          fetch-depth: 0', '          fetch-depth: 1').length, 1);
  assert.strictEqual(check(line({ sha: 'v4', comment: '' }), line(NEW)).length, 1, 'the old one was no pin');
});

test('a moved SHA whose label no longer fits fails, and the reason says how to label it', () => {
  for (const [old, now] of [['# v4', '# v4'], ['# v4.4.0', '# v4.4.0'], ['# v4.4.0', ''], ['', '']]) {
    assert.match(check(line({ comment: old && ` ${old}` }), line({ sha: B, comment: now && ` ${now}` })).join('\n'), /^\S+:2 moves the SHA but not its version comment: label the pin with its full version[^\n]*$/, `${old} to ${now}`);
  }
});

test('a moved pin has to be the commit its version tag names', () => {
  const C = 'c'.repeat(40);
  const errors = (lines, action = 'actions/checkout') => {
    const { moved } = checkPins([entry('ci/action.yml')], () => [line({ action }), line({ ...NEW, action })]);
    return checkTags(moved, (repo, tag) => {
      assert.deepStrictEqual([repo, tag], [action.split('/').slice(0, 2).join('/'), 'v7.0.1']);
      return lines && lines.map(([sha, ref]) => `${sha}\t${ref}\n`).join('');
    });
  };
  assert.deepStrictEqual(errors([[B, 'refs/tags/v7.0.1']]), []);
  assert.deepStrictEqual(errors([[C, 'refs/tags/v7.0.1'], [B, 'refs/tags/v7.0.1^{}']]), [], 'an annotated tag');
  assert.deepStrictEqual(errors([[B, 'refs/tags/v7.0.1']], 'github/codeql-action/init'), [], 'an action in a folder');

  const other = /^ci\/action\.yml:1 is labelled v7\.0\.1, but actions\/checkout has that tag on c{40}: /;
  assert.match(errors([[C, 'refs/tags/v7.0.1']])[0], other);
  assert.match(errors([[B, 'refs/tags/v7.0.1'], [C, 'refs/tags/v7.0.1^{}']])[0], other, "the tag's own SHA is no commit");
  assert.match(errors([])[0], /has no such tag/);
  assert.match(errors([[B, 'refs/tags/x/refs/tags/v7.0.1']])[0], /has no such tag/, 'a longer name that ends the same');
  assert.match(errors(null)[0], /can't be read/);
});

test('any other change to a file fails, whatever its lines', () => {
  assert.match(check(line(), `${line(NEW)}\n        with:`)[0], /gains or loses lines/);
  assert.match(check(`${line()}\n        with:`, line(NEW))[0], /gains or loses lines/);
  assert.match(check(line(), line(NEW), 'README.md')[0], /not a YAML file/);
  assert.match(pinErrors([], () => assert.fail())[0], /changes nothing/);
  const never = () => assert.fail('a file that is not there both times is never read');
  for (const [srcMode, dstMode] of [['000000', '100644'], ['100644', '000000'], ['100644', '100755'], ['100644', '120000'], ['120000', '120000'], ['160000', '160000']]) {
    assert.match(pinErrors([{ path: 'a.yml', srcMode, dstMode }], never)[0], /added, deleted, or changes/, `${srcMode} ${dstMode}`);
  }
  // One good file doesn't carry a bad one.
  assert.strictEqual(pinErrors([entry('a.yml'), entry('b.js')], () => [line(), line(NEW)]).length, 1);
});
