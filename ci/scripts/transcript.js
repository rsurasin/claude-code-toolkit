'use strict';

/**
 * The session record: what the CI review's session actually ran, read from
 * claude-code-action's execution file (the SDK messages of the session), not
 * from the reviewer's own words. The workflow posts it beside each review
 * round, so a claim like "I ran the tests" can be checked against it.
 *
 * Usage: node transcript.js <execution-file> --sha <short-sha>
 * Prints the record as Markdown. A missing or unreadable file prints a
 * record that says so; the script never fails the job.
 */

const fs = require('fs');

// Small enough that many rounds fit in one comment (65,536 characters).
const MAX_CALLS = 60;
const MAX_TARGET = 160;

/** One line naming what a tool call acted on. */
function target(tool, input) {
  const i = input && typeof input === 'object' ? input : {};
  let text;
  if (typeof i.command === 'string') text = i.command;
  else if (typeof i.file_path === 'string') text = i.file_path;
  else if (typeof i.pattern === 'string') text = i.path ? `${i.pattern} in ${i.path}` : i.pattern;
  else if (typeof i.path === 'string') text = i.line ? `${i.path}:${i.line}` : i.path;
  else text = JSON.stringify(i);
  text = text.replace(/\s*\n\s*/g, ' ↵ ').trim();
  return text.length > MAX_TARGET ? `${text.slice(0, MAX_TARGET - 1)}…` : text;
}

/**
 * The tool calls in a session, in order, each with its status: `ran`,
 * `refused` (a permission denial), `failed` (the tool returned an error) or
 * `no result`.
 */
function summarize(messages) {
  const list = Array.isArray(messages) ? messages : [];
  const calls = [];
  const results = new Map();
  const refused = new Set();
  let complete = false;
  for (const m of list) {
    const content = m && m.message && Array.isArray(m.message.content) ? m.message.content : [];
    if (m && m.type === 'assistant') {
      for (const c of content) {
        if (c && c.type === 'tool_use') calls.push({ id: c.id, tool: String(c.name), target: target(c.name, c.input) });
      }
    } else if (m && m.type === 'user') {
      for (const c of content) {
        if (c && c.type === 'tool_result') results.set(c.tool_use_id, Boolean(c.is_error));
      }
    } else if (m && m.type === 'result') {
      complete = true;
      for (const d of Array.isArray(m.permission_denials) ? m.permission_denials : []) {
        if (d && d.tool_use_id) refused.add(d.tool_use_id);
      }
    }
  }
  for (const c of calls) {
    if (refused.has(c.id)) c.status = 'refused';
    else if (!results.has(c.id)) c.status = 'no result';
    else c.status = results.get(c.id) ? 'failed' : 'ran';
  }
  const count = (s) => calls.filter((c) => c.status === s).length;
  return { calls, refused: count('refused'), failed: count('failed'), complete };
}

/** A code fence longer than any backtick run inside the text. */
function fence(text) {
  const longest = Math.max(0, ...(text.match(/`+/g) || []).map((r) => r.length));
  return '`'.repeat(Math.max(3, longest + 1));
}

/**
 * The record as Markdown, for the review comment and the job summary. With
 * `countsOnly` it leaves out what each call read, which can point at a
 * finding whose details are withheld.
 */
function render(summary, sha, { countsOnly = false } = {}) {
  const head = `**Session record (${sha})**, written by the workflow from the session transcript, not by the reviewer`;
  if (!summary) return `${head}: no transcript, so what the review ran is unknown.\n`;
  const { calls, refused, failed, complete } = summary;
  const n = calls.length;
  // Without the final result message the session was cut short, or the file
  // isn't the shape this script reads: never let that read as a clean run.
  const warn = complete ? '' : ' The transcript has no final result, so this list may be incomplete.';
  const line = `${head}: ${n} tool call${n === 1 ? '' : 's'}, ${refused} refused, ${failed} failed.${warn}`;
  if (n === 0) return `${line}\n`;
  if (countsOnly) return `${line} What they read is withheld with a security finding.\n`;
  const shown = calls.slice(0, MAX_CALLS).map((c) => `${c.status.padEnd(9)} ${c.tool}  ${c.target}`);
  if (n > MAX_CALLS) shown.push(`… ${n - MAX_CALLS} more`);
  const body = shown.join('\n');
  const f = fence(body);
  return `${line}\n\n<details><summary>What the session ran</summary>\n\n${f}text\n${body}\n${f}\n\n</details>\n`;
}

function main(argv) {
  const file = argv[0];
  const at = argv.indexOf('--sha');
  const sha = at >= 0 && argv[at + 1] ? argv[at + 1] : 'unknown commit';
  let summary = null;
  try {
    summary = summarize(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch {
    // no transcript: the record says so
  }
  process.stdout.write(render(summary, sha));
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { summarize, render, target, fence, MAX_CALLS, MAX_TARGET };
