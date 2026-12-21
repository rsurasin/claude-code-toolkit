'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const t = require('./transcript');

const use = (id, name, input) => ({ type: 'assistant', message: { content: [{ type: 'text', text: 'x' }, { type: 'tool_use', id, name, input }] } });
const result = (id, isError = false) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: isError, content: 'out' }] } });
const done = (denied = []) => ({ type: 'result', subtype: 'success', permission_denials: denied.map((id) => ({ tool_name: 'Bash', tool_use_id: id, tool_input: {} })) });

test('a call that ran, one that was refused and one that failed', () => {
  const s = t.summarize([
    use('a', 'Bash', { command: 'git diff origin/main...HEAD' }),
    result('a'),
    use('b', 'Bash', { command: "node --test 'ci/scripts/*.test.js'" }),
    result('b', true),
    use('c', 'Read', { file_path: '/repo/ci/reviewer.md' }),
    result('c', true),
    done(['b']),
  ]);
  assert.deepStrictEqual(s.calls.map((c) => [c.status, c.tool, c.target]), [
    ['ran', 'Bash', 'git diff origin/main...HEAD'],
    ['refused', 'Bash', "node --test 'ci/scripts/*.test.js'"],
    ['failed', 'Read', '/repo/ci/reviewer.md'],
  ]);
  assert.strictEqual(s.refused, 1);
  assert.strictEqual(s.failed, 1);
});

test('a call with no result is not counted as run', () => {
  const s = t.summarize([use('a', 'Bash', { command: 'gh pr view 1' }), done()]);
  assert.strictEqual(s.calls[0].status, 'no result');
});

test('targets: grep pattern and path, inline comment path and line, newlines folded, long text cut', () => {
  assert.strictEqual(t.target('Grep', { pattern: 'eval', path: 'src' }), 'eval in src');
  assert.strictEqual(t.target('mcp__github_inline_comment__create_inline_comment', { path: 'a.js', line: 3, body: 'b' }), 'a.js:3');
  assert.strictEqual(t.target('Bash', { command: 'cat <<EOF\nhi\nEOF' }), 'cat <<EOF ↵ hi ↵ EOF');
  const long = t.target('Bash', { command: 'x'.repeat(500) });
  assert.strictEqual(long.length, t.MAX_TARGET);
  assert.ok(long.endsWith('…'));
});

test('render: counts, statuses, and a fence no command can close', () => {
  const s = t.summarize([use('a', 'Bash', { command: 'echo ```' }), result('a'), done()]);
  const md = t.render(s, 'abc1234');
  assert.match(md, /^\*\*Session record \(abc1234\)\*\*, written by the workflow from the session transcript, not by the reviewer: 1 tool call, 0 refused, 0 failed\./);
  assert.match(md, /\n````text\nran       Bash  echo ```\n````\n/);
});

test('render: no transcript and an empty session say so', () => {
  assert.match(t.render(null, 'abc1234'), /no transcript, so what the review ran is unknown/);
  assert.match(t.render(t.summarize([done()]), 'abc1234'), /0 tool calls, 0 refused, 0 failed\.\n$/);
});

test('render: a transcript with no final result is flagged, not read as clean', () => {
  const md = t.render(t.summarize([{ type: 'system', subtype: 'init' }]), 'abc1234');
  assert.match(md, /0 tool calls, 0 refused, 0 failed\. The transcript has no final result, so this list may be incomplete\./);
  assert.doesNotMatch(t.render(t.summarize([done()]), 'abc1234'), /no final result/);
});

test('render: more calls than the cap are counted, not listed', () => {
  const msgs = [];
  for (let i = 0; i < t.MAX_CALLS + 5; i++) msgs.push(use(`id${i}`, 'Bash', { command: `git log -${i}` }), result(`id${i}`));
  const md = t.render(t.summarize(msgs), 'abc1234');
  assert.match(md, new RegExp(`${t.MAX_CALLS + 5} tool calls`));
  assert.match(md, /… 5 more\n/);
  assert.match(md, new RegExp(`git log -${t.MAX_CALLS - 1}\\n`));
  assert.doesNotMatch(md, new RegExp(`git log -${t.MAX_CALLS}\\n`));
});

test('CLI: reads the execution file, and a missing file never fails', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'transcript-'));
  try {
    const file = path.join(dir, 'claude-execution-output.json');
    fs.writeFileSync(file, JSON.stringify([use('a', 'Bash', { command: 'git show origin/main:REVIEW.md' }), result('a'), done()]));
    const script = path.join(__dirname, 'transcript.js');
    const ok = spawnSync(process.execPath, [script, file, '--sha', 'abc1234'], { encoding: 'utf8' });
    assert.strictEqual(ok.status, 0);
    assert.match(ok.stdout, /1 tool call, 0 refused/);
    assert.match(ok.stdout, /ran {7}Bash {2}git show origin\/main:REVIEW\.md/);
    const missing = spawnSync(process.execPath, [script, path.join(dir, 'none.json'), '--sha', 'abc1234'], { encoding: 'utf8' });
    assert.strictEqual(missing.status, 0);
    assert.match(missing.stdout, /no transcript/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
