#!/usr/bin/env node
'use strict';

// Stop hook: when Claude ends a turn in this repo, run the AGENTS.md verify
// command. Exit 2 sends Claude back with the failures on stderr (any other
// non-zero exit means "the hook broke" to Claude Code). After MAX_TRIES failed
// tries in one session it exits 0 with a warning, so a check Claude can't fix
// doesn't hold the session; CI still runs the same checks on the PR.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const MAX_TRIES = 3;
const TAIL_LINES = 80;

const CHECKS = [
  ['node scripts/check-repo.js', ['scripts/check-repo.js']],
  [
    "node --test 'skills/*/scripts/*.test.js' 'scripts/*.test.js'",
    ['--test', 'skills/*/scripts/*.test.js', 'scripts/*.test.js'],
  ],
];

function tail(text, n) {
  const lines = text.trimEnd().split('\n');
  return lines.length > n ? ['…', ...lines.slice(-n)].join('\n') : lines.join('\n');
}

// Runs the checks in order and stops at the first failure, like `&&`.
function runChecks(cwd) {
  for (const [label, args] of CHECKS) {
    const r = spawnSync(process.execPath, args, {
      cwd,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    if (r.error || r.status !== 0) {
      const out = `${r.stdout || ''}${r.stderr || ''}${r.error ? String(r.error) : ''}`;
      return { ok: false, output: `$ ${label}\n${tail(out, TAIL_LINES)}` };
    }
  }
  return { ok: true, output: '' };
}

function triesFile(stateDir, sessionId) {
  const id = String(sessionId || 'unknown').replace(/[^A-Za-z0-9_-]/g, '_');
  return path.join(stateDir, `claude-code-toolkit-stop-${id}.tries`);
}

// Returns { code, stdout, stderr } for one Stop event.
function decide({ input, stateDir, check }) {
  const file = triesFile(stateDir, input && input.session_id);
  const result = check();
  if (result.ok) {
    fs.rmSync(file, { force: true });
    return { code: 0, stdout: '', stderr: '' };
  }
  let tries = 0;
  try {
    tries = parseInt(fs.readFileSync(file, 'utf8'), 10) || 0;
  } catch {
    // no earlier failure in this session
  }
  tries += 1;
  fs.writeFileSync(file, String(tries));
  if (tries > MAX_TRIES) {
    const message =
      `Stop hook: the repo checks still fail after ${MAX_TRIES} tries, so this turn ends anyway. ` +
      'Run the AGENTS.md verify command before merging.';
    return { code: 0, stdout: JSON.stringify({ systemMessage: message }), stderr: '' };
  }
  return {
    code: 2,
    // Non-blank stdout keeps Claude Code from reading a "No such file" in the
    // test output as a missing hook script.
    stdout: 'Checks failed',
    stderr: `${result.output}\n\nRepo checks failed (try ${tries} of ${MAX_TRIES}). Fix them before you stop.\n`,
  };
}

function main() {
  let input = {};
  try {
    input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
  } catch {
    // run the checks even without a readable hook input
  }
  const cwd = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
  const { code, stdout, stderr } = decide({
    input,
    stateDir: os.tmpdir(),
    check: () => runChecks(cwd),
  });
  if (stdout) process.stdout.write(`${stdout}\n`);
  if (stderr) process.stderr.write(stderr);
  process.exitCode = code;
}

if (require.main === module) main();

module.exports = { decide, triesFile, MAX_TRIES };
