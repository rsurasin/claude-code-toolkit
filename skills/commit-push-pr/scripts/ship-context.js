#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

// Non-code extensions for Step 1b /simplify skip check.
const NON_CODE_EXTS = new Set([
  '.md',
  '.mdx',
  '.txt',
  '.rst',
  '.adoc',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.svg',
  '.webp',
  '.ico',
  '.pdf',
  '.mp4',
  '.mov',
  '.webm',
  '.woff',
  '.woff2',
  '.ttf',
  '.eot',
  '.otf',
]);

const NON_CODE_BASENAMES = new Set([
  'LICENSE',
  'LICENSE.txt',
  'LICENSE.md',
  'NOTICE',
  'AUTHORS',
  'CHANGELOG',
  'CODEOWNERS',
]);

function isHarnessFile(relPath) {
  const norm = relPath.replace(/\\/g, '/').replace(/^\.\//, '');
  const base = path.posix.basename(norm);

  // Agent instruction files at any depth
  if (
    base === 'AGENTS.md' ||
    base === 'AGENTS.override.md' ||
    base === 'CLAUDE.md' ||
    base === 'CLAUDE.local.md' ||
    base === 'GEMINI.md' ||
    base === '.cursorrules' ||
    base === '.windsurfrules' ||
    base === '.clinerules'
  ) {
    return true;
  }

  // Copilot instructions
  if (
    norm === '.github/copilot-instructions.md' ||
    norm.startsWith('.github/instructions/')
  ) {
    return true;
  }

  // Everything under .agents/, .claude/, .gemini/, .cursor/
  if (
    norm.startsWith('.agents/') ||
    norm.startsWith('.claude/') ||
    norm.startsWith('.gemini/') ||
    norm.startsWith('.cursor/')
  ) {
    return true;
  }

  // Common lint config files (at any depth)
  if (
    /^\.eslintrc(?:\..+)?$/.test(base) ||
    /^eslint\.config\.(?:js|cjs|mjs|ts|cts|mts)$/.test(base) ||
    /^\.prettierrc(?:\..+)?$/.test(base) ||
    /^prettier\.config\.(?:js|cjs|mjs|ts)$/.test(base) ||
    /^biome\.jsonc?$/.test(base) ||
    /^ruff\.toml$/.test(base) ||
    /^\.ruff\.toml$/.test(base) ||
    /^\.flake8$/.test(base) ||
    /^\.pylintrc$/.test(base) ||
    /^\.rubocop\.ya?ml$/.test(base) ||
    /^\.golangci\.ya?ml$/.test(base) ||
    /^\.shellcheckrc$/.test(base) ||
    /^\.markdownlint(?:\..+)?$/.test(base) ||
    /^\.stylelintrc(?:\..+)?$/.test(base) ||
    /^stylelint\.config\.(?:js|cjs|mjs)$/.test(base) ||
    /^\.editorconfig$/.test(base)
  ) {
    return true;
  }

  return false;
}

function isNonCodeFile(relPath) {
  const norm = relPath.replace(/\\/g, '/').replace(/^\.\//, '');
  const base = path.posix.basename(norm);
  // Build/CI files are code even if yaml/json; only clear doc/media files are non-code
  if (norm.startsWith('.github/workflows/')) return false;
  if (NON_CODE_BASENAMES.has(base)) return true;
  const ext = path.posix.extname(base).toLowerCase();
  return NON_CODE_EXTS.has(ext);
}

/**
 * Compute gh pr create / gh pr edit flags deterministically from ship-mode state
 * and the drafted PR body's Needs human review line.
 */
function computePrFlags(options = {}) {
  const hardStop = options.hardStop || 'none';
  if (!['none', 'unattended-blocked', 'attended-proceed'].includes(hardStop)) {
    throw new Error(
      `Invalid --hard-stop "${hardStop}" (expected none, unattended-blocked, or attended-proceed)`
    );
  }

  let needsHumanReviewLine = null;
  if (options.bodyMarkdown) {
    const m = options.bodyMarkdown.match(/^\*\*Needs human review:?\*\*:?\s*(.+)$/m);
    if (m) needsHumanReviewLine = m[1].trim();
  }

  const isNormalReview =
    needsHumanReviewLine !== null &&
    /^nothing beyond a normal review\.?$/i.test(needsHumanReviewLine);

  const triageFailed = Boolean(options.triageFailed);
  if (triageFailed && hardStop === 'none') {
    throw new Error(
      '--triage-failed is a hard stop: pass --hard-stop unattended-blocked or --hard-stop attended-proceed'
    );
  }

  // Every hard stop opens a draft; a failed triage is always a hard stop (checked above).
  const draft = hardStop !== 'none';
  const blockedPrefix = hardStop === 'unattended-blocked';
  const needsHumanReviewLabel = draft || !isNormalReview;

  let title = options.title || null;
  if (title !== null) {
    if (blockedPrefix && !title.startsWith('[BLOCKED]')) {
      title = `[BLOCKED] ${title}`;
    } else if (!blockedPrefix && title.startsWith('[BLOCKED]')) {
      title = title.replace(/^\[BLOCKED\]\s*/, '');
    }
  }

  const createFlags = [];
  if (draft) createFlags.push('--draft');
  if (needsHumanReviewLabel) createFlags.push('--label', 'needs-human-review');

  const editLabelFlag = needsHumanReviewLabel
    ? ['--add-label', 'needs-human-review']
    : ['--remove-label', 'needs-human-review'];

  return {
    draft,
    blockedPrefix,
    needsHumanReviewLabel,
    title,
    createFlags,
    editLabelFlag,
    needsHumanReviewLine,
  };
}

/**
 * Inspect diff against baseBranch to determine:
 * - whether /simplify must run (any code file changed)
 * - which harness files changed (must go on Needs human review)
 * - which root and nested AGENTS.md / CLAUDE.md files cover changed files (Step 2 Tests)
 */
function inspectDiff(repoDir, baseBranch) {
  const out = execFileSync(
    'git',
    ['diff', '--name-only', '-z', '--end-of-options', `${baseBranch}...HEAD`],
    { cwd: repoDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
  );
  const changedFiles = out
    .split('\0')
    .filter(Boolean);

  const codeFiles = changedFiles.filter((f) => !isNonCodeFile(f));
  const simplifyRequired = codeFiles.length > 0;
  let simplifySkipReason = null;
  if (!simplifyRequired) {
    const allMd = changedFiles.every((f) => /\.mdx?$/i.test(f));
    simplifySkipReason = allMd
      ? 'Skipped — docs-only diff'
      : 'Skipped — non-code diff';
  }

  const changedHarnessFiles = changedFiles.filter(isHarnessFile);

  // Instruction files covering changed paths (Step 2 item 1 Tests)
  const isAgentsRepo = fs.existsSync(path.join(repoDir, 'AGENTS.md'));
  const targetFilename = isAgentsRepo ? 'AGENTS.md' : 'CLAUDE.md';
  const instructionFilesSet = new Set();

  if (isAgentsRepo) {
    instructionFilesSet.add('AGENTS.md');
  } else {
    if (fs.existsSync(path.join(repoDir, 'CLAUDE.md'))) {
      instructionFilesSet.add('CLAUDE.md');
    }
    if (fs.existsSync(path.join(repoDir, '.claude', 'CLAUDE.md'))) {
      instructionFilesSet.add('.claude/CLAUDE.md');
    }
  }

  // Climb each changed file's folders; a folder already seen has had its
  // ancestors checked too, so stop there.
  const visitedDirs = new Set();
  for (const file of changedFiles) {
    let dir = path.posix.dirname(file.replace(/\\/g, '/'));
    while (dir && dir !== '.' && dir !== '/' && !visitedDirs.has(dir)) {
      visitedDirs.add(dir);
      const candidate = path.posix.join(dir, targetFilename);
      if (fs.existsSync(path.join(repoDir, candidate))) {
        instructionFilesSet.add(candidate);
      }
      dir = path.posix.dirname(dir);
    }
  }

  return {
    baseBranch,
    changedFiles,
    codeFiles,
    simplifyRequired,
    simplifySkipReason,
    changedHarnessFiles,
    repoInstructionModel: isAgentsRepo ? 'AGENTS.md' : 'CLAUDE.md',
    instructionFilesForTests: [...instructionFilesSet].sort(),
  };
}

function printHelp() {
  console.log(`Usage:
  # Determine gh pr create / gh pr edit flags:
  node ship-context.js flags [--body-file <path>] [--hard-stop none|unattended-blocked|attended-proceed] [--triage-failed] [--title "<title>"] [--json]

  # Inspect <base>...HEAD for /simplify, changed harness files, and nested AGENTS.md/CLAUDE.md:
  node ship-context.js diff-info --base <ref> [--repo <dir>] [--json]
`);
}

function main(argv) {
  const subcmd = argv[0];
  if (!subcmd || subcmd === '--help' || subcmd === '-h') {
    printHelp();
    return subcmd ? 0 : 2;
  }

  const rest = argv.slice(1);
  const json = rest.includes('--json');

  if (subcmd === 'flags') {
    let bodyFile = null;
    let hardStop = 'none';
    let triageFailed = false;
    let title = null;
    let existingPr = false;

    for (let i = 0; i < rest.length; i++) {
      const a = rest[i];
      if (a === '--json') continue;
      if (a === '--body-file') bodyFile = rest[++i];
      else if (a === '--hard-stop') hardStop = rest[++i];
      else if (a === '--triage-failed') triageFailed = true;
      else if (a === '--title') title = rest[++i];
      else if (a === '--existing-pr') existingPr = true;
      else {
        console.error(`Error: unknown argument ${a}`);
        return 2;
      }
    }

    let bodyMarkdown = null;
    if (bodyFile) {
      if (!fs.existsSync(bodyFile)) {
        console.error(`Error: file not found: ${bodyFile}`);
        return 2;
      }
      bodyMarkdown = fs.readFileSync(bodyFile, 'utf8');
    }

    let res;
    try {
      res = computePrFlags({ bodyMarkdown, hardStop, triageFailed, title });
    } catch (err) {
      console.error(`Error: ${err.message}`);
      return 2;
    }

    if (json) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(`draft: ${res.draft ? 'yes' : 'no'}`);
      console.log(`blocked_prefix: ${res.blockedPrefix ? 'yes' : 'no'}`);
      console.log(`needs_human_review_label: ${res.needsHumanReviewLabel ? 'yes' : 'no'}`);
      if (res.title !== null) console.log(`title: ${res.title}`);
      if (existingPr) {
        console.log(`gh_pr_edit_flags: ${res.editLabelFlag.join(' ')}`);
      } else {
        console.log(`gh_pr_create_flags: ${res.createFlags.join(' ') || '(none)'}`);
      }
    }
    return 0;
  }

  if (subcmd === 'diff-info') {
    let baseBranch = null;
    let repoDir = process.cwd();
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i];
      if (a === '--json') continue;
      if (a === '--base') baseBranch = rest[++i];
      else if (a === '--repo') repoDir = rest[++i];
      else {
        console.error(`Error: unknown argument ${a}`);
        return 2;
      }
    }
    if (!baseBranch) {
      console.error('Error: --base <ref> is required');
      return 2;
    }

    let info;
    try {
      info = inspectDiff(repoDir, baseBranch);
    } catch (err) {
      console.error(`Error: ${err.message}`);
      return 1;
    }

    if (json) {
      console.log(JSON.stringify(info, null, 2));
    } else {
      console.log(`changed_files: ${info.changedFiles.length}`);
      console.log(
        `simplify: ${info.simplifyRequired ? 'RUN' : info.simplifySkipReason}`
      );
      console.log(
        `changed_harness_files: ${info.changedHarnessFiles.length > 0 ? info.changedHarnessFiles.join(', ') : 'none'}`
      );
      console.log(
        `instruction_files_for_tests: ${info.instructionFilesForTests.length > 0 ? info.instructionFilesForTests.join(', ') : 'none'}`
      );
    }
    return 0;
  }

  console.error(`Error: unknown subcommand "${subcmd}"`);
  printHelp();
  return 2;
}

if (require.main === module) {
  process.exit(main(process.argv.slice(2)));
}

module.exports = {
  isHarnessFile,
  isNonCodeFile,
  computePrFlags,
  inspectDiff,
  main,
};
