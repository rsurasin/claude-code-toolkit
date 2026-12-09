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

// Non-code for the /simplify skip but never docs-only for gate scoping: MDX
// carries JSX and imports, SVG can carry script, and CODEOWNERS decides who
// must approve a change.
const DOCS_ONLY_EXCLUDED_EXTS = new Set(['.mdx', '.svg']);
const DOCS_ONLY_EXCLUDED_BASENAMES = new Set(['CODEOWNERS']);

// Agent instruction file names, in lower case (isHarnessFile compares in
// lower case). AGENT.md is read by Amp and Zed, CONVENTIONS.md by Aider.
const HARNESS_BASENAMES = new Set([
  'agents.md',
  'agents.override.md',
  'agent.md',
  'claude.md',
  'claude.local.md',
  'gemini.md',
  'warp.md',
  'crush.md',
  'qwen.md',
  'conventions.md',
  '.cursorrules',
  '.windsurfrules',
  '.clinerules',
]);

// A symlink (120000) or gitlink (160000) is never docs-only, whatever its
// name: its target is outside the reviewed text.
const NON_DOCS_MODES = new Set(['120000', '160000']);

function isHarnessFile(relPath) {
  // Compared in lower case: a case-insensitive filesystem (macOS, Windows,
  // WSL under /mnt) loads claude.md or AGENTS.MD as the instruction file.
  const norm = relPath.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
  const base = path.posix.basename(norm);

  // Agent instruction files at any depth
  if (HARNESS_BASENAMES.has(base)) {
    return true;
  }

  // Copilot instructions
  if (
    norm === '.github/copilot-instructions.md' ||
    norm.startsWith('.github/instructions/')
  ) {
    return true;
  }

  // Everything under .agents/, .claude/, .gemini/, .cursor/, .clinerules/ at any depth
  if (/(?:^|\/)\.(?:agents|claude|gemini|cursor|clinerules)\//.test(norm)) {
    return true;
  }

  // Common lint config files (at any depth)
  if (
    /^\.eslintrc(?:\..+)?$/.test(base) ||
    /^eslint\.config\.(?:js|cjs|mjs|ts|cts|mts)$/.test(base) ||
    /^\.eslintignore$/.test(base) ||
    /^tslint\.json$/.test(base) ||
    /^\.jshint(?:rc|ignore)$/.test(base) ||
    /^\.oxlintrc\.json$/.test(base) ||
    /^\.prettierrc(?:\..+)?$/.test(base) ||
    /^prettier\.config\.(?:js|cjs|mjs|ts|cts|mts)$/.test(base) ||
    /^\.prettierignore$/.test(base) ||
    /^biome\.jsonc?$/.test(base) ||
    /^ruff\.toml$/.test(base) ||
    /^\.ruff\.toml$/.test(base) ||
    /^\.flake8$/.test(base) ||
    /^\.pylintrc$/.test(base) ||
    /^\.rubocop(?:_todo)?\.ya?ml$/.test(base) ||
    /^\.golangci\.(?:ya?ml|toml)$/.test(base) ||
    /^\.?rustfmt\.toml$/.test(base) ||
    /^\.?clippy\.toml$/.test(base) ||
    /^\.swiftlint\.ya?ml$/.test(base) ||
    /^\.pre-commit-config\.ya?ml$/.test(base) ||
    /^\.clang-(?:tidy|format)$/.test(base) ||
    /^\.yamllint(?:\.[^.]+)?$/.test(base) ||
    /^\.hadolint\.ya?ml$/.test(base) ||
    /^detekt\.ya?ml$/.test(base) ||
    /^phpcs\.xml(?:\.dist)?$/.test(base) ||
    /^phpstan\.neon(?:\.dist)?$/.test(base) ||
    /^\.shellcheckrc$/.test(base) ||
    /^\.markdownlint(?:-cli2)?(?:\..+)?$/.test(base) ||
    /^\.markdownlintignore$/.test(base) ||
    /^\.stylelintrc(?:\..+)?$/.test(base) ||
    /^stylelint\.config\.(?:js|cjs|mjs|ts|cts|mts)$/.test(base) ||
    /^\.stylelintignore$/.test(base) ||
    /^\.editorconfig$/.test(base)
  ) {
    return true;
  }

  return false;
}

// Fails closed: a file that may instruct an agent or configure a tool is
// never docs-only, even when no harness yet reads that path.
function isAgentOrSkillPrompt(relPath) {
  const norm = relPath.replace(/\\/g, '/').replace(/^\.\//, '');
  const base = path.posix.basename(norm);
  const dirs = norm.split('/').slice(0, -1);

  // Skill definitions at any depth, in any case
  if (base.toLowerCase() === 'skill.md') {
    return true;
  }

  // Prompt, chat mode, instructions, and agent files by suffix, and any
  // markdown or text file with "prompt" in its name (system-prompt.md,
  // system_prompt.txt)
  if (
    /\.(?:prompt|chatmode|instructions|agent)\.mdx?$/i.test(base) ||
    /prompt[^/]*\.(?:mdx?|txt)$/i.test(base)
  ) {
    return true;
  }

  // A .txt file under a source folder at any depth is likely loaded at
  // runtime (a prompt or template), so it is reviewed as code
  if (
    /\.txt$/i.test(base) &&
    dirs.some((dir) => /^(?:src|lib|app)$/i.test(dir))
  ) {
    return true;
  }

  // Anything under a dot-directory at any depth (.claude-plugin/, .github/,
  // .windsurf/, .kiro/, .roo/, .continue/, .junie/, ...)
  if (dirs.some((dir) => dir.startsWith('.'))) {
    return true;
  }

  // Agent, skill, command, prompt, eval, and output style dirs at any depth,
  // singular or plural, except under a top-level docs/ dir
  if (
    dirs[0] !== 'docs' &&
    dirs.some((dir) =>
      /^(?:agents?|skills?|commands?|prompts?|evals?|output-styles)$/i.test(dir)
    )
  ) {
    return true;
  }

  return false;
}

function isNonCodeFile(relPath) {
  const norm = relPath.replace(/\\/g, '/').replace(/^\.\//, '');
  const base = path.posix.basename(norm);
  // Build/CI/dependency manifests are code even if yaml/json/txt
  if (norm.startsWith('.github/workflows/')) return false;
  if (
    base.toLowerCase() === 'cmakelists.txt' ||
    /(?:requirements|constraints)[^/]*\.txt$/i.test(base) ||
    /(?:^|\/)requirements\/(?:.+\/)?[^/]+\.txt$/i.test(norm) ||
    /^(?:runtime|packages|apt|bindep)\.txt$/i.test(base)
  ) {
    return false;
  }
  if (
    NON_CODE_BASENAMES.has(base) ||
    /^LICENSE(?:-[A-Za-z0-9_-]+(?:\.\d+)*)?(?:\.(?:txt|md|rst|adoc))?$/i.test(base)
  ) {
    return true;
  }
  const ext = path.posix.extname(base).toLowerCase();
  return NON_CODE_EXTS.has(ext);
}

function isDocsOnlyFile(relPath) {
  const base = path.posix.basename(relPath.replace(/\\/g, '/'));
  const ext = path.posix.extname(base).toLowerCase();
  return (
    isNonCodeFile(relPath) &&
    !DOCS_ONLY_EXCLUDED_EXTS.has(ext) &&
    !DOCS_ONLY_EXCLUDED_BASENAMES.has(base) &&
    !isHarnessFile(relPath) &&
    !isAgentOrSkillPrompt(relPath)
  );
}

/**
 * Parse `git diff --raw --no-renames -z` output into { path, srcMode, dstMode }.
 */
function parseRawDiff(out) {
  const fields = String(out).split('\0');
  const entries = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const meta = fields[i];
    if (!meta.startsWith(':')) break;
    const [srcMode, dstMode] = meta.slice(1).split(' ');
    entries.push({ path: fields[i + 1], srcMode, dstMode });
  }
  return entries;
}

function isDocsOnlyEntry(entry) {
  return (
    !NON_DOCS_MODES.has(entry.srcMode) &&
    !NON_DOCS_MODES.has(entry.dstMode) &&
    isDocsOnlyFile(entry.path)
  );
}

// Site generators that run .md as code: Docusaurus v3 compiles it as MDX
// (JSX and imports) by default, and VitePress and VuePress compile it into
// Vue components (<script setup>, components, template expressions). In a
// repo with one of their configs, at any depth, no .md file is docs-only.
// Matched against the full path, since the VitePress and VuePress configs
// are named by their folder.
const MD_AS_CODE_CONFIG_RE =
  /(?:^|\/)(?:(?:docusaurus\.config|\.vitepress\/config(?:\/index)?|\.vuepress\/config)\.(?:js|cjs|mjs|ts|cts|mts)|\.vuepress\/config\.(?:ya?ml|toml))$/i;

/**
 * List the configs at <ref> that make .md compile as code (MDX or Vue).
 */
function findMdAsCodeConfigs(repoDir, ref) {
  const out = execFileSync(
    'git',
    ['ls-tree', '-r', '--name-only', '-z', '--end-of-options', ref],
    {
      cwd: repoDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 256 * 1024 * 1024,
    }
  );
  return out
    .split('\0')
    .filter((p) => p && MD_AS_CODE_CONFIG_RE.test(p));
}

function isDocsOnlyDiff(entries, mdAsCode) {
  return (
    entries.length > 0 &&
    entries.every((e) => isDocsOnlyEntry(e) && !(mdAsCode && /\.md$/i.test(e.path)))
  );
}

const DOCS_ONLY_INAPPLICABLE_GATES = [
  'Runtime verification',
  'Code review (built-in)',
  'Security',
  'Security (built-in)',
  'Performance',
];

/**
 * Extract the full `**Needs human review:**` paragraph without eating newlines
 * into the next heading, joining wrapped continuation lines.
 */
function extractNeedsHumanReview(markdown) {
  const lines = String(markdown || '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\*\*Needs human review:?\*\*:?[ \t]*(.*)$/);
    if (!m) continue;
    const parts = [];
    const first = m[1].trim();
    if (first) parts.push(first);
    for (let j = i + 1; j < lines.length; j++) {
      const next = lines[j].trim();
      if (!next) break;
      if (/^#{1,6}\s+/.test(next)) break;
      if (/^\*\*[^*]+:\*\*/.test(next)) break;
      parts.push(next);
    }
    const joined = parts.join(' ').trim();
    return joined || null;
  }
  return null;
}

/**
 * Resolve the git repository root via `git rev-parse --show-toplevel`,
 * throwing if the directory does not exist or is not inside a git work tree.
 */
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
 * Compute gh pr create / gh pr edit flags deterministically from ship-mode state
 * and the drafted PR body's Needs human review line.
 */
function computePrFlags(options = {}) {
  const hardStop = options.hardStop === undefined ? 'none' : options.hardStop;
  if (typeof hardStop !== 'string' || !['none', 'unattended-blocked', 'attended-proceed'].includes(hardStop)) {
    throw new Error(
      `Invalid --hard-stop "${hardStop}" (expected none, unattended-blocked, or attended-proceed)`
    );
  }

  let needsHumanReviewLine = null;
  if (options.bodyMarkdown) {
    needsHumanReviewLine = extractNeedsHumanReview(options.bodyMarkdown);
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

  const existingPrReadyAction = draft ? 'undo' : 'ready';

  return {
    draft,
    blockedPrefix,
    needsHumanReviewLabel,
    title,
    createFlags,
    editLabelFlag,
    existingPrReadyUndo: draft,
    existingPrReadyAction,
    needsHumanReviewLine,
  };
}

/**
 * Inspect diff against baseBranch to determine:
 * - whether /simplify must run (any code file changed)
 * - whether Step 2 gates qualify for docs-only scoping (non-empty diff where
 *   every file is plain docs/content/media, excluding harness & prompt files)
 * - which harness files changed (must go on Needs human review)
 * - which root and nested AGENTS.md / CLAUDE.md files cover changed files (Step 2 Tests)
 */
function inspectDiff(repoDir, baseBranch, headRef = 'HEAD') {
  const rootDir = resolveRepoRoot(repoDir);
  const targetHead = headRef || 'HEAD';
  const out = execFileSync(
    'git',
    [
      'diff',
      '--raw',
      '--no-renames',
      '-z',
      '--end-of-options',
      `${baseBranch}...${targetHead}`,
    ],
    {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      // The default 1 MiB overflows (ENOBUFS) at about 14k changed files
      maxBuffer: 256 * 1024 * 1024,
    }
  );
  const entries = parseRawDiff(out);
  const changedFiles = entries.map((e) => e.path);

  const codeFiles = changedFiles.filter((f) => !isNonCodeFile(f));
  const simplifyRequired = codeFiles.length > 0;
  const mdAsCodeConfigs = findMdAsCodeConfigs(rootDir, targetHead);
  const docsOnlyGates = isDocsOnlyDiff(entries, mdAsCodeConfigs.length > 0);
  let simplifySkipReason = null;
  if (!simplifyRequired) {
    if (changedFiles.length === 0) {
      simplifySkipReason = 'Skipped — empty diff (no changed files; verify --base)';
    } else {
      // "docs-only" only when the gate scope agrees, so an AGENTS.md or
      // SKILL.md change (full gate scope) is never called docs-only.
      simplifySkipReason = docsOnlyGates
        ? 'Skipped — docs-only diff'
        : 'Skipped — non-code diff';
    }
  }

  const gateScope = docsOnlyGates ? 'docs-only' : 'full';
  const inapplicableGates = docsOnlyGates ? [...DOCS_ONLY_INAPPLICABLE_GATES] : [];

  const changedHarnessFiles = changedFiles.filter(isHarnessFile);

  // Instruction files covering changed paths (Step 2 item 1 Tests)
  const isAgentsRepo = fs.existsSync(path.join(rootDir, 'AGENTS.md'));
  const targetFilename = isAgentsRepo ? 'AGENTS.md' : 'CLAUDE.md';
  const instructionFilesSet = new Set();

  if (isAgentsRepo) {
    instructionFilesSet.add('AGENTS.md');
  } else {
    if (fs.existsSync(path.join(rootDir, 'CLAUDE.md'))) {
      instructionFilesSet.add('CLAUDE.md');
    }
    if (fs.existsSync(path.join(rootDir, '.claude', 'CLAUDE.md'))) {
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
      if (fs.existsSync(path.join(rootDir, candidate))) {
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
    docsOnlyGates,
    gateScope,
    inapplicableGates,
    changedHarnessFiles,
    mdAsCodeConfigs,
    repoInstructionModel: isAgentsRepo ? 'AGENTS.md' : 'CLAUDE.md',
    instructionFilesForTests: [...instructionFilesSet].sort(),
  };
}

function printHelp() {
  console.log(`Usage:
  # Determine gh pr create / gh pr edit flags:
  node ship-context.js flags [--body-file <path>] [--hard-stop none|unattended-blocked|attended-proceed] [--triage-failed] [--title "<title>"] [--json]

  # Inspect <base>...<head> for /simplify, gate scope, changed harness files, and nested AGENTS.md/CLAUDE.md:
  node ship-context.js diff-info --base <ref> [--head <ref>] [--repo <dir>] [--json]
`);
}

function requireFlagValue(args, idx, flagName) {
  const val = args[idx + 1];
  if (val === undefined || val.trim() === '' || val.startsWith('--')) {
    throw new Error(`${flagName} requires a non-empty value`);
  }
  return val;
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

    try {
      for (let i = 0; i < rest.length; i++) {
        const a = rest[i];
        if (a === '--json') continue;
        if (a === '--body-file') {
          bodyFile = requireFlagValue(rest, i, '--body-file');
          i++;
        } else if (a === '--hard-stop') {
          hardStop = requireFlagValue(rest, i, '--hard-stop');
          i++;
        } else if (a === '--triage-failed') {
          triageFailed = true;
        } else if (a === '--title') {
          title = requireFlagValue(rest, i, '--title');
          i++;
        } else if (a === '--existing-pr') {
          existingPr = true;
        } else {
          throw new Error(`unknown argument ${a}`);
        }
      }
    } catch (err) {
      console.error(`Error: ${err.message}`);
      return 2;
    }

    let bodyMarkdown = null;
    if (bodyFile !== null) {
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
        console.log(`gh_pr_ready_undo: ${res.existingPrReadyUndo ? 'yes' : 'no'}`);
        console.log(
          `gh_pr_ready_action: ${
            res.existingPrReadyAction === 'undo'
              ? 'undo (run: gh pr ready <number> --undo)'
              : 'ready (if currently a draft from a cleared hard stop, run: gh pr ready <number>)'
          }`
        );
      } else {
        console.log(`gh_pr_create_flags: ${res.createFlags.join(' ') || '(none)'}`);
      }
    }
    return 0;
  }

  if (subcmd === 'diff-info') {
    let baseBranch = null;
    let headRef = 'HEAD';
    let repoDir = null;
    try {
      for (let i = 0; i < rest.length; i++) {
        const a = rest[i];
        if (a === '--json') continue;
        if (a === '--base') {
          baseBranch = requireFlagValue(rest, i, '--base');
          i++;
        } else if (a === '--head') {
          headRef = requireFlagValue(rest, i, '--head');
          i++;
        } else if (a === '--repo') {
          repoDir = requireFlagValue(rest, i, '--repo');
          i++;
        } else {
          throw new Error(`unknown argument ${a}`);
        }
      }
    } catch (err) {
      console.error(`Error: ${err.message}`);
      return 2;
    }
    if (!baseBranch) {
      console.error('Error: --base <ref> is required');
      return 2;
    }

    let rootDir;
    try {
      rootDir = resolveRepoRoot(repoDir);
    } catch (err) {
      console.error(`Error: ${err.message}`);
      return 2;
    }

    let info;
    try {
      info = inspectDiff(rootDir, baseBranch, headRef);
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
      console.log(`gate_scope: ${info.gateScope}`);
      if (info.inapplicableGates.length > 0) {
        console.log(`inapplicable_gates: ${info.inapplicableGates.join(', ')}`);
      }
      if (info.mdAsCodeConfigs.length > 0) {
        console.log(`md_compiled_as_code: ${info.mdAsCodeConfigs.join(', ')}`);
      }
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
  NON_CODE_EXTS,
  NON_CODE_BASENAMES,
  DOCS_ONLY_EXCLUDED_EXTS,
  DOCS_ONLY_EXCLUDED_BASENAMES,
  HARNESS_BASENAMES,
  NON_DOCS_MODES,
  DOCS_ONLY_INAPPLICABLE_GATES,
  isHarnessFile,
  isAgentOrSkillPrompt,
  isNonCodeFile,
  isDocsOnlyFile,
  parseRawDiff,
  isDocsOnlyEntry,
  MD_AS_CODE_CONFIG_RE,
  findMdAsCodeConfigs,
  isDocsOnlyDiff,
  extractNeedsHumanReview,
  resolveRepoRoot,
  computePrFlags,
  inspectDiff,
  main,
};
