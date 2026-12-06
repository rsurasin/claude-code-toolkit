#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const VALID_TYPES = [
  'feat',
  'fix',
  'refactor',
  'style',
  'docs',
  'test',
  'chore',
  'perf',
  'ci',
];

const HEADER_RE = new RegExp(
  `^(${VALID_TYPES.join('|')})(?:\\(([a-zA-Z0-9_./-]+)\\))?(!)?:\\s(.+)$`
);

const MAX_SUBJECT_LEN = 72;

const DEV_TASKS_BOOKKEEPING_RE =
  /\b(?:update|sync|record|log)\s+(?:dev-tasks|task\s+context|tasks\.md|context\.md)\b/i;
const DEV_TASKS_LEAK_RE = /\.claude\/dev(?:\/|(?=$|[\s"'`),.:;!?\]}]))/;
const SKIP_ENV_FILE_RE = /^\.env(?:\.[^.]+)*\.(?:example|sample|template|dist)$/i;

/**
 * Validate a conventional commit message against the commit-message skill rules.
 */
function checkCommitMessage(rawMessage) {
  const errors = [];
  const warnings = [];
  const text = String(rawMessage || '').replace(/\r\n/g, '\n').trimEnd();
  if (!text.trim()) {
    return { ok: false, errors: ['Commit message is empty'], warnings };
  }

  const lines = text.split('\n');
  const header = lines[0];
  const isRevert = /^Revert\s+"[^"]+"$/.test(header);

  if (!isRevert && header.length > MAX_SUBJECT_LEN) {
    errors.push(
      `Subject line is ${header.length} chars (max ${MAX_SUBJECT_LEN}): "${header}"`
    );
  }

  if (!isRevert) {
    const m = header.match(HEADER_RE);
    if (!m) {
      errors.push(
        `Subject line does not follow "<type>(<scope>)[!]: <subject>" with type in [${VALID_TYPES.join(', ')}]: "${header}"`
      );
    } else {
      const [, type, scope, bang, subject] = m;
      if (/^[A-Z]/.test(subject)) {
        errors.push(
          `Subject must start with a lowercase letter after the colon: "${subject}"`
        );
      }
      if (subject.endsWith('.')) {
        errors.push(`Subject must not end with a period: "${subject}"`);
      }
      if (
        /^(?:wip|temp(?:\s+(?:fix|commit|change|changes|hack))?|stuff|fix\s+stuff|minor\s+changes|updates?)\s*$/i.test(
          subject.trim()
        )
      ) {
        errors.push(`Subject is too vague / anti-pattern: "${subject}"`);
      }
      if (scope && type === 'fix' && scope.toLowerCase() === 'bug') {
        errors.push('Redundant scope "fix(bug)" — use the affected area as scope');
      }

      const bodyText = lines.slice(2).join('\n');
      const hasBreakingFooter = /^BREAKING CHANGE:\s*\S/m.test(bodyText);
      if (hasBreakingFooter && !bang) {
        errors.push(
          'Message has a `BREAKING CHANGE:` footer but subject is missing `!` before the colon'
        );
      }
      if (bang && !hasBreakingFooter) {
        warnings.push(
          'Subject has `!` breaking-change marker without a `BREAKING CHANGE:` footer'
        );
      }
    }
  }

  // Blank line between subject and body
  if (lines.length > 1 && lines[1].trim() !== '') {
    errors.push('Missing blank line between subject line and commit body');
  }

  // Zero dev-tasks trace
  for (let i = 0; i < lines.length; i++) {
    if (DEV_TASKS_LEAK_RE.test(lines[i])) {
      errors.push(
        `Dev-tasks leak (line ${i + 1}): commit message must carry zero trace of .claude/dev/`
      );
    }
    if (DEV_TASKS_BOOKKEEPING_RE.test(lines[i])) {
      errors.push(
        `Dev-tasks bookkeeping mention (line ${i + 1}): commit message must describe the code change only`
      );
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
  };
}

function resolveRepoRoot(explicitRepoDir) {
  const startDir = explicitRepoDir ? path.resolve(explicitRepoDir) : process.cwd();
  if (explicitRepoDir) {
    if (!fs.existsSync(startDir) || !fs.statSync(startDir).isDirectory()) {
      throw new Error(`Repository directory not found: ${explicitRepoDir}`);
    }
  }
  try {
    const top = execFileSync('git', ['rev-parse', '--show-toplevel'], {
      cwd: startDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
    if (!top) {
      throw new Error(`Not a git work tree: ${explicitRepoDir || startDir}`);
    }
    return top;
  } catch {
    throw new Error(`Not a git work tree: ${explicitRepoDir || startDir}`);
  }
}

/**
 * Check git staged files for forbidden paths (.env, .claude/dev/, build artifacts).
 * Excludes staged deletions (`--diff-filter=d`) so `git rm --cached .env` succeeds.
 */
function checkStagedFiles(repoDir) {
  const rootDir = resolveRepoRoot(repoDir);
  const out = execFileSync(
    'git',
    ['diff', '--cached', '--name-only', '--diff-filter=d', '-z'],
    {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );
  const addedOut = execFileSync(
    'git',
    ['diff', '--cached', '--name-only', '--diff-filter=A', '-z'],
    {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );
  const staged = out
    .split('\0')
    .filter(Boolean);
  const addedSet = new Set(addedOut.split('\0').filter(Boolean).map((f) => f.replace(/\\/g, '/')));
  const forbidden = [];
  for (const f of staged) {
    const norm = f.replace(/\\/g, '/');
    const base = norm.split('/').pop();
    if (norm.startsWith('.claude/dev/')) {
      forbidden.push(`${norm} (dev-tasks state — must stay gitignored)`);
    } else if (
      (base === '.env' || base.startsWith('.env.') || base === '.envrc') &&
      !SKIP_ENV_FILE_RE.test(base)
    ) {
      forbidden.push(`${norm} (secret/env file)`);
    } else if (/(?:^|\/)(?:node_modules|__pycache__)\//.test(norm)) {
      forbidden.push(`${norm} (build/dependency artifact)`);
    } else if (/^(?:dist|build|target)\//.test(norm) && addedSet.has(norm)) {
      forbidden.push(`${norm} (build/dependency artifact)`);
    }
  }
  return { staged, forbidden };
}

function printHelp() {
  console.log(`Usage:
  node check-commit-msg.js --file <path> [--check-staged] [--repo <dir>] [--json]
  node check-commit-msg.js --file - [--check-staged] [--repo <dir>] [--json] <<'EOF'
  <message>
  EOF
`);
}

function main(argv) {
  let file = null;
  let message = null;
  let checkStaged = false;
  let repoDir = null;
  let json = false;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') {
      printHelp();
      return 0;
    } else if (a === '--json') {
      json = true;
    } else if (a === '--file') {
      file = argv[++i];
    } else if (a === '--message' || a === '-m') {
      message = argv[++i];
    } else if (a === '--check-staged') {
      checkStaged = true;
    } else if (a === '--repo') {
      repoDir = argv[++i];
    } else {
      console.error(`Error: unknown argument ${a}`);
      return 2;
    }
  }

  if (file === null && message === null) {
    printHelp();
    return 2;
  }

  let raw;
  if (file === '-') {
    raw = fs.readFileSync(0, 'utf8');
  } else if (file !== null) {
    if (!fs.existsSync(file)) {
      console.error(`Error: file not found: ${file}`);
      return 2;
    }
    raw = fs.readFileSync(file, 'utf8');
  } else {
    raw = message;
  }

  const res = checkCommitMessage(raw);
  let stagedCheck = null;
  if (checkStaged) {
    let rootDir;
    try {
      rootDir = resolveRepoRoot(repoDir);
    } catch (err) {
      console.error(`Error: ${err.message}`);
      return 2;
    }
    try {
      stagedCheck = checkStagedFiles(rootDir);
      for (const f of stagedCheck.forbidden) {
        res.errors.push(`Forbidden staged file: ${f}`);
      }
      res.ok = res.errors.length === 0;
    } catch (err) {
      res.errors.push(`Could not inspect staged files: ${err.message}`);
      res.ok = false;
    }
  }

  if (json) {
    console.log(JSON.stringify({ ...res, stagedCheck }, null, 2));
  } else if (res.ok) {
    console.log('OK: commit message passed all checks');
    for (const w of res.warnings) console.log(`Warning: ${w}`);
  } else {
    console.log(`FAIL: commit message failed ${res.errors.length} check(s):`);
    for (const e of res.errors) console.log(`- ${e}`);
    for (const w of res.warnings) console.log(`Warning: ${w}`);
  }
  return res.ok ? 0 : 1;
}

if (require.main === module) {
  process.exit(main(process.argv.slice(2)));
}

module.exports = {
  VALID_TYPES,
  resolveRepoRoot,
  checkCommitMessage,
  checkStagedFiles,
  main,
};
