#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

// Non-code extensions used by docs-only gate scoping (synced with check-pr-body.js).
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

// Non-code files excluded from docs-only gate scoping: MDX carries JSX and
// imports, SVG can carry script, and CODEOWNERS decides who must approve a
// change.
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
  'Security (built-in)',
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

  const reviewFailed = Boolean(options.reviewFailed);
  if (reviewFailed && hardStop === 'none') {
    throw new Error(
      '--review-failed is a hard stop: pass --hard-stop unattended-blocked or --hard-stop attended-proceed'
    );
  }

  // Every hard stop opens a draft; a failed independent review is always a hard stop (checked above).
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
 * - whether gates qualify for docs-only scoping (non-empty diff where
 *   every file is plain docs/content/media, excluding harness & prompt files)
 * - which harness files changed (must go on Needs human review)
 * - which root and nested AGENTS.md / CLAUDE.md files cover changed files (Tests)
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
  const mdAsCodeConfigs = findMdAsCodeConfigs(rootDir, targetHead);
  const docsOnlyGates = isDocsOnlyDiff(entries, mdAsCodeConfigs.length > 0);

  const gateScope = docsOnlyGates ? 'docs-only' : 'full';
  const inapplicableGates = docsOnlyGates ? [...DOCS_ONLY_INAPPLICABLE_GATES] : [];

  const changedHarnessFiles = changedFiles.filter(isHarnessFile);

  // Instruction files covering changed paths (Tests gate)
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
    emptyDiff: changedFiles.length === 0,
    docsOnlyGates,
    gateScope,
    inapplicableGates,
    changedHarnessFiles,
    mdAsCodeConfigs,
    repoInstructionModel: isAgentsRepo ? 'AGENTS.md' : 'CLAUDE.md',
    instructionFilesForTests: [...instructionFilesSet].sort(),
  };
}

// --- review-check: mechanical invariants of a code-reviewer report ---

const SEVERITY_RANK = { LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 };
const REVIEW_SOURCES = new Set(['code-reviewer', '/code-review', '/security-review']);
const REVIEW_FINDING_RE =
  /^(?:-|\*)\s+\*\*\[(CRITICAL|HIGH|MEDIUM|LOW)\]\*\*\s*(\[security\]\s*)?\(([^)\n]+)\)\s*(.+)$/;

const DISPUTED_RE = /\bdisputed:\s*\S/i;
// `[security]` written anywhere after the sources and before the ` — `
// separator (after the sources, the ID or the location, in backticks or
// not), where it is not read. Kept in step with check-pr-body.js.
const MISPLACED_SECURITY_RE = /^(?:(?!\s(?:—|–|--?)(?:\s|$)).)*?(?<=^|\s)`?\[security\]`?(?=\s|$)/i;

/**
 * A Resolved entry names its fix commit as "fixed in <sha>" (also "resolved",
 * "removed" or "reverted", "in" or "by", the SHA in backticks or bold, or
 * after "commit", "commits" or "the fix commit"). A bare run of hex digits elsewhere in the text, such as an
 * issue number or a word like "defaced", is not a fix commit.
 * Kept in step with check-pr-body.js.
 */
const FIX_COMMIT_RE = /\b(?:fixed|resolved|removed|reverted)\s+(?:in|by)\s+(?:(?:the\s+)?(?:fix\s+|cleanup\s+)?commits?\s+)?[`*]*[0-9a-f]{7,40}[`*]*(?![0-9a-z])/i;

/**
 * The ID and location at the head of a finding's text, right after its
 * sources: `F<n> path:LINE — what is wrong`. Returns `{ id, path, line }`:
 * `id` is `F<n>` or null, `line` is `LINE`, `LINE-LINE` or null, and
 * `path` is null when the finding names no location.
 * The path is the first token, optionally in backticks, with any characters
 * and no extension needed (`Dockerfile:12`, `app/[id]/page.tsx:10`), and a
 * leading `./` dropped. A token without a `/` or a `:LINE` counts only when
 * the ` — ` separator follows it (a marker such as `(harness)` may sit
 * between), so a finding with no location never takes a word of its prose.
 * An absolute path runs to the separator, so it may hold a space. Wrapping
 * `*`, quotes, `()` or `[]`, trailing punctuation and a `:COL` after the
 * line are dropped, so `**lib/db.js:2**` and `lib/db.js:2:5` keep line 2.
 * Kept in step with check-pr-body.js.
 */
function parseFindingHead(text) {
  const idMatch = String(text).match(/^\s*(F\d+)(?=\s|$)/);
  const id = idMatch ? idMatch[1] : null;
  const none = { id, path: null, line: null };
  const sep = /^\s*(?:\([^()\n]*\)\s*)?(?:(?:—|–|--?)(?=\s|$)|$)/;
  const rest = String(text).slice(idMatch ? idMatch[0].length : 0).replace(/^\s+/, '');
  let token = null;
  let after = '';
  const ticked = rest.match(/^`([^`\n]+)`/);
  if (ticked) {
    token = ticked[1].trim();
    after = rest.slice(ticked[0].length);
  } else {
    const word = rest.match(/^[^\s`—–]+/);
    if (!word) return none;
    token = word[0];
    after = rest.slice(token.length);
    const abs = rest.match(/^(\/[^`\n]*?)\s+(?=(?:\([^()\n]*\)\s*)?(?:—|–|--?)(?:\s|$))/);
    if (token.startsWith('/') && !sep.test(after) && abs) {
      token = abs[1];
      after = rest.slice(token.length);
    }
  }
  for (let prev = null; prev !== token; ) {
    prev = token;
    token = token
      .replace(/[,;:.]+$/, '')
      .replace(/^\*+|\*+$/g, '')
      .replace(/^\(([^()]*)\)$|^\[([^[\]]*)\]$|^"([^"]*)"$|^'([^']*)'$/, (_, a, b, c, d) => a ?? b ?? c ?? d);
  }
  if (!token || /^(?:n\/a|none|-+)$/i.test(token)) return none;
  if (!sep.test(after) && !/\/|:\d+(?:-\d+)?(?::\d+)?$/.test(token)) return none;
  const m = token.match(/^(.+?)(?::(\d+(?:-\d+)?)(?::\d+)?)?$/);
  const file = m[1].replace(/^(?:\.\/)+/, '');
  return file ? { id, path: file, line: m[2] || null } : none;
}

/** Text under `### <name>` (the heading may carry a note), or null. */
function reviewSection(markdown, name) {
  const heading = new RegExp(`^###\\s+${name}\\b[^\\n]*$`, 'm').exec(markdown);
  if (!heading) return null;
  const after = markdown.slice(heading.index + heading[0].length);
  const next = /^#{1,3}\s+/m.exec(after);
  return (next ? after.slice(0, next.index) : after).trim();
}

/**
 * Bullets of a section (wrapped lines joined), or [] for "None", with or
 * without emphasis marks (`_None_`, `**None**`), or a line that is only
 * "No findings" (up to two words between). A section that opens with "None"
 * and then lists findings, with or without their dash, is an error, and
 * they are still read.
 */
function reviewBullets(text, name, errors) {
  if (!text) return [];
  const first = text.split(/\r?\n/, 1)[0];
  const none =
    /^(?:[-*]\s+)?[_*]*none(?![a-z0-9])/i.test(first) ||
    /^(?:[-*]\s+)?[_*]*no(?:\s+\w+){0,2}\s+findings?[.*_]*\s*$/i.test(first);
  if (none) {
    const rest = text.replace(/^[^\n]*\n?/, '');
    if (!/^\s*[-*]\s+/m.test(rest) && !/\*\*\[(?:CRITICAL|HIGH|MEDIUM|LOW)\]\*\*/.test(rest)) return [];
    errors.push(`${name}: the section opens with "None" but lists entries after it; write the entries alone, or "None" alone`);
    text = rest;
  }
  const bullets = [];
  let margin = 0; // indent of the bullet that opened the current finding
  for (const raw of text.split(/\r?\n/)) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const indent = raw.length - raw.trimStart().length;
    // A line indented deeper than its finding's bullet is a continuation,
    // a nested list of details included. A bullet that opens with a
    // severity always starts a finding, since a report may be indented
    // as a whole and the section's first line has lost its indent.
    if (bullets.length > 0 && indent > margin && !/^(?:-|\*)\s+\*\*\[/.test(trimmed)) {
      // A nested bullet that opens with a severity in another form or with
      // a finding ID is a finding written in the wrong place or format,
      // not a detail: joining it would hide it under the one above.
      if (/^(?:-|\*)\s+[*_`[(]*(?:(?:CRITICAL|HIGH|MEDIUM|LOW)\b|F\d+[\]*_`)]*(?:[\s:]|$))/.test(trimmed)) {
        errors.push(`${name}: a nested bullet opens with a severity or a finding ID; a finding starts its own bullet as "- **[SEVERITY]** ...", and a detail must not open with one: "${trimmed}"`);
      } else bullets[bullets.length - 1] += ` ${trimmed}`;
    } else if (/^(?:-|\*)\s+/.test(trimmed)) {
      bullets.push(trimmed);
      margin = indent;
    } else errors.push(`${name}: line is not a finding bullet (an empty section reads "None"; a detail goes on the finding's line or indented under it): "${trimmed}"`);
  }
  return bullets;
}

/**
 * The trailing `→` call of an introduced finding. `Failure:` text may hold
 * arrows of its own, so the rightmost arrow that parses as a call wins.
 */
function parseCall(body) {
  const arrows = [...body.matchAll(/(?:→|->)\s*/g)];
  for (let i = arrows.length - 1; i >= 0; i--) {
    const call = body.slice(arrows[i].index + arrows[i][0].length).trim();
    if (/^must fix(?:\s*\([^)]*\))?\.?$/i.test(call)) return { type: 'must fix' };
    if (/^contained(?:\s*\([^)]*\))?\.?$/i.test(call)) return { type: 'contained' };
    const nc = call.match(/^not contained:\s*(scope|contract|size)\s*(?:—|--|-)\s*\S/i);
    if (nc) return { type: 'not contained', test: nc[1].toLowerCase() };
  }
  return null;
}

/**
 * Check a code-reviewer report (ship/release mode) against the rules in
 * agents/code-reviewer.md, so ship mode re-dispatches the reviewer instead of
 * applying a list that breaks them. Ship mode never edits the list itself.
 */
function checkReview(markdown, options = {}) {
  const errors = [];
  const verdictMatch = markdown.match(/^\*\*Verdict:\*\*\s*(.+)$/m);
  const fixLoopMatch = markdown.match(/^\*\*Fix loop:\*\*\s*(.+)$/m);
  if (!verdictMatch) errors.push('Missing `**Verdict:**` line');
  if (!fixLoopMatch) errors.push('Missing `**Fix loop:**` line');

  const sections = {};
  for (const name of ['Introduced', 'Existing', 'Resolved']) {
    const text = reviewSection(markdown, name);
    if (text === null && name !== 'Resolved') {
      errors.push(`Missing \`### ${name}\` section`);
    }
    sections[name] = [];
    for (const line of reviewBullets(text, name, errors)) {
      const m = line.match(REVIEW_FINDING_RE);
      if (!m) {
        errors.push(`${name}: expected "- **[SEVERITY]** [security] (<sources>) F<n> path:LINE — ...": "${line}"`);
        continue;
      }
      const sources = m[3].split(',').map((s) => s.trim()).filter(Boolean);
      for (const src of sources) {
        if (!REVIEW_SOURCES.has(src)) {
          errors.push(`${name}: unknown source "${src}" (expected ${[...REVIEW_SOURCES].join(', ')}): "${line}"`);
        }
      }
      if (sources.includes('/security-review') && !m[2]) {
        errors.push(`${name}: a /security-review finding must carry \`[security]\` right after its severity: "${line}"`);
      }
      if (MISPLACED_SECURITY_RE.test(m[4])) {
        errors.push(`${name}: \`[security]\` goes right after the severity, before the sources: "${line}"`);
      }
      const call = name === 'Introduced' ? parseCall(m[4]) : null;
      if (name === 'Introduced' && !call) {
        errors.push(`Introduced: finding must end in "→ must fix", "→ contained", or "→ not contained: scope|contract|size — <reason>": "${line}"`);
      }
      if (name === 'Existing' && /(?:→|->)\s*(?:must fix|contained|not contained)\b/i.test(m[4])) {
        errors.push(`Existing: an existing finding carries no \`→\` call: "${line}"`);
      }
      const disputed = DISPUTED_RE.test(m[4]);
      if (disputed && name !== 'Introduced') {
        errors.push(`${name}: \`Disputed:\` goes on a finding kept under Introduced at its grade: "${line}"`);
      }
      const head = parseFindingHead(m[4]);
      sections[name].push({
        section: name,
        severity: m[1],
        security: Boolean(m[2]),
        sources,
        call,
        disputed,
        fixCommit: FIX_COMMIT_RE.test(m[4]),
        line,
        id: head.id,
        file: head.path || '',
        lines: head.line,
      });
    }
  }

  const introduced = sections.Introduced;
  const critHigh = introduced.filter((f) => SEVERITY_RANK[f.severity] >= 3);
  const inScopeMediums = introduced.filter(
    (f) => f.severity === 'MEDIUM' && !(f.call && f.call.type === 'not contained' && f.call.test === 'scope')
  );
  const containedMedium = introduced.some(
    (f) => f.severity === 'MEDIUM' && f.call && f.call.type === 'contained'
  );
  for (const f of introduced) {
    if (!f.call) continue;
    const mustFix =
      SEVERITY_RANK[f.severity] >= 3 || (inScopeMediums.length >= 2 && inScopeMediums.includes(f));
    if (mustFix && f.call.type !== 'must fix') {
      errors.push(`Introduced: this ${f.severity} must be "→ must fix" (${SEVERITY_RANK[f.severity] >= 3 ? 'every introduced CRITICAL/HIGH' : `${inScopeMediums.length} in-scope MEDIUMs`}): "${f.line}"`);
    } else if (!mustFix && f.call.type === 'must fix') {
      errors.push(`Introduced: "→ must fix" is only for CRITICAL/HIGH or 2+ in-scope MEDIUMs; this ${f.severity} is contained or not contained: "${f.line}"`);
    }
  }

  const expectedFixLoop =
    critHigh.length > 0 || inScopeMediums.length >= 2 || containedMedium ? 'REQUIRED' : 'NOT REQUIRED';
  if (fixLoopMatch) {
    const stated = /^NOT REQUIRED\b/.test(fixLoopMatch[1].trim())
      ? 'NOT REQUIRED'
      : /^REQUIRED\b/.test(fixLoopMatch[1].trim())
        ? 'REQUIRED'
        : null;
    if (!stated) {
      errors.push(`Invalid \`**Fix loop:**\` value "${fixLoopMatch[1].trim()}"`);
    } else if (stated !== expectedFixLoop) {
      errors.push(`\`**Fix loop:**\` says ${stated}, but the Introduced findings (${critHigh.length} CRITICAL/HIGH, ${inScopeMediums.length} in-scope MEDIUM, ${containedMedium ? 'a' : 'no'} contained MEDIUM) make it ${expectedFixLoop}`);
    }
  }

  const highest = introduced.reduce(
    (acc, f) => (!acc || SEVERITY_RANK[f.severity] > SEVERITY_RANK[acc] ? f.severity : acc),
    null
  );
  if (verdictMatch) {
    const verdict = verdictMatch[1].trim();
    const expected = highest ? `ISSUES (${highest})` : 'PASS';
    // The verdict may be wrapped in emphasis or backticks and followed by
    // punctuation and a note ("PASS. No findings.").
    const stated = verdict.replace(/^[`*_]+/, '');
    if (!new RegExp(`^${expected.replace(/[()]/g, '\\$&')}(?:[\\s.,;:\`*_—–-]|$)`).test(stated)) {
      errors.push(`\`**Verdict:**\` says "${verdict}", but the Introduced findings make it "${expected}"`);
    }
  }

  checkCarriedForward([].concat(options.previous || []), sections, errors);
  if (options.changedLines) {
    checkExistingOnChangedLines(sections.Existing, options.changedLines, errors, options.repoRoot);
  }

  // A Dropped entry is a drop with one of the two reasons code-reviewer
  // allows, or a duplicate merged into a listed /code-review finding. Every
  // /code-review candidate is a finding or a Dropped entry, never just gone.
  const codeReviewFiles = new Set(
    [...sections.Introduced, ...sections.Existing, ...sections.Resolved]
      .filter((f) => f.sources.includes('/code-review') && f.file)
      .map((f) => f.file)
  );
  let droppedCodeReview = 0;
  for (const line of reviewBullets(reviewSection(markdown, 'Dropped'), 'Dropped', errors)) {
    const body = line.replace(/^(?:-|\*)\s+/, '');
    const style = body.match(/^`?style\s*\(([^)]+)\)`?:\s+.+?(?:—|--|-)\s*no project rule\b/i);
    const merged = body.match(/^`?\/code-review`?:\s+.+?(?:—|--|-)\s*merged into\s+`?([^\s`:]+):\d+/i);
    if (/^`?\/code-review`?:\s+.+?(?:—|--|-)\s*can['’]t happen:\s*\S/i.test(body)) {
      droppedCodeReview++;
    } else if (style) {
      if (style[1].includes('/code-review')) droppedCodeReview++;
    } else if (merged) {
      if (codeReviewFiles.has(merged[1].replace(/^(?:\.\/)+/, ''))) {
        droppedCodeReview++;
      } else {
        errors.push(`Dropped: "merged into" must name the path:LINE of a listed finding that names /code-review as a source: "${line}"`);
      }
    } else {
      errors.push(`Dropped: an entry must read "/code-review: <candidate> — can't happen: <code path>", "/code-review: <candidate> — merged into <path:LINE of the listed finding>" or "style (<source>): <what> — no project rule": "${line}"`);
    }
  }
  if (Number.isInteger(options.codeReviewCandidates)) {
    const kept = [...sections.Introduced, ...sections.Existing, ...sections.Resolved].filter((f) =>
      f.sources.includes('/code-review')
    ).length;
    if (kept + droppedCodeReview < options.codeReviewCandidates) {
      errors.push(`/code-review reported ${options.codeReviewCandidates} candidate(s), but this report accounts for ${kept + droppedCodeReview} (${kept} finding(s) naming /code-review as a source, ${droppedCodeReview} /code-review Dropped entr${droppedCodeReview === 1 ? 'y' : 'ies'}): list each one as a finding or under Dropped (a duplicate as "merged into <path:LINE>")`);
    }
  }

  return {
    ok: errors.length === 0,
    fixLoop: expectedFixLoop,
    introduced: introduced.length,
    existing: sections.Existing.length,
    resolved: sections.Resolved.length,
    disputed: introduced.filter((f) => f.disputed).length,
    findings: sections,
    errors,
  };
}

/**
 * Carry the record of open introduced findings (first grades) through one
 * report, in run order, matching findings by ID (`F<n>`). `state` is the
 * previous call's result, or `{}` before the first report. A record finding
 * is closed when its ID is under Introduced at the same or a higher severity
 * or under Resolved naming its fix commit, keeping `[security]`. Otherwise
 * (Existing, a lower grade, or gone) it is `unmatched` and stays in the
 * record at its first grade, taking the place of a lower Introduced entry
 * with its ID, so it counts once. An ID not in the record is a new finding.
 * Also returned: Introduced and Resolved entries with no ID (`missing`), an
 * ID already used in the same report (`duplicates`), and an ID an earlier
 * report used under Introduced or Resolved that is no longer open, a resolved
 * one (`reused`): a new finding takes a new number. A Resolved line repeated
 * from an earlier report is not a reuse. Kept in step with check-pr-body.js.
 */
function carryRecord(state, entries) {
  const rank = { LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 };
  const record = state.record || [];
  const seen = new Set(state.seen || []);
  const open = new Set(record.map((r) => r.id).filter(Boolean));
  const byId = new Map();
  const missing = [];
  const duplicates = [];
  const reused = [];
  for (const e of entries) {
    if (!e.id) {
      if (e.section !== 'Existing') missing.push(e);
    } else if (byId.has(e.id)) {
      duplicates.push(e);
    } else {
      byId.set(e.id, e);
      if (e.section !== 'Resolved' && seen.has(e.id) && !open.has(e.id)) reused.push(e);
    }
  }
  const unmatched = record.filter((r) => {
    const e = r.id ? byId.get(r.id) : null;
    const closes = e && (e.section === 'Introduced' || (e.section === 'Resolved' && e.fixCommit));
    return !(closes && rank[e.severity] >= rank[r.severity] && (e.security || !r.security));
  });
  const left = [...unmatched];
  const next = [];
  for (const e of entries) {
    if (e.section !== 'Introduced') continue;
    const i = e.id && byId.get(e.id) === e ? left.findIndex((r) => r.id === e.id) : -1;
    if (i < 0) {
      next.push(e);
      continue;
    }
    const r = left.splice(i, 1)[0];
    const severity = rank[r.severity] > rank[e.severity] ? r.severity : e.severity;
    next.push({ ...e, severity, security: r.security || e.security });
  }
  for (const [id, e] of byId) if (e.section !== 'Existing') seen.add(id);
  return { record: [...next, ...left], seen: [...seen], unmatched, missing, duplicates, reused };
}

/**
 * Every Introduced and Resolved finding carries a unique ID. A re-review or
 * closing review is checked against the record built from every earlier
 * report of the run (first review first), by ID, so the first grade holds
 * across rounds: a severity may rise, never fall, and an introduced finding
 * never becomes existing. It leaves only as Resolved with its fix commit. A
 * reviewer that disagrees keeps the grade and writes `Disputed: <argument>`
 * on the finding, for the human to decide.
 */
function checkCarriedForward(previousMarkdowns, sections, errors) {
  let state = {};
  previousMarkdowns.forEach((md, i) => {
    const f = checkReview(md).findings;
    state = carryRecord(state, [...f.Introduced, ...f.Existing, ...f.Resolved]);
    if (state.missing.length > 0) {
      errors.push(
        `Earlier report ${i + 1}: ${state.missing.length} Introduced or Resolved finding(s) carry no ID (F<n>), so they can't be matched to this report: every report of the run needs IDs`
      );
    }
  });
  const res = carryRecord(state, [...sections.Introduced, ...sections.Existing, ...sections.Resolved]);
  for (const f of res.missing) {
    errors.push(
      `${f.section}: a finding needs its ID (F<n>) right after its sources, as "(<sources>) F<n> path:LINE — ...", kept in every later report: "${f.line}"`
    );
  }
  for (const f of res.duplicates) {
    errors.push(`${f.section}: ${f.id} is already on another finding in this report; IDs are unique within a report: "${f.line}"`);
  }
  for (const f of res.reused) {
    errors.push(
      `${f.section}: ${f.id} was used in an earlier report and is no longer open (it was resolved); a new finding takes a new, unused ID: "${f.line}"`
    );
  }
  for (const f of res.unmatched.filter((r) => r.id)) {
    errors.push(
      `Earlier report: an introduced ${f.severity}${f.security ? ' [security]' : ''} finding in ${f.file || 'no file'} is not listed again under Introduced at ${f.severity} or higher${f.security ? ' with \`[security]\`' : ''}, or under Resolved as "fixed in <sha>", keeping its ID ${f.id}. A grade may rise but never fall or move to Existing; to disagree, keep it at its grade and add \`Disputed: <argument>\`: "${f.line}"`
    );
  }
}

/**
 * Changed line ranges per file in the new side of unified `git diff` output:
 * Map<path, [[start, end], ...]>. A pure deletion changes no line there.
 * Context lines are counted and skipped, so output wider than `-U0` (a
 * user's `diff.interHunkContext` fuses nearby hunks) reads the same.
 */
function parseChangedLines(diffOutput) {
  const changed = new Map();
  let file = null;
  let oldLeft = 0; // old-side lines still to read in the current hunk
  let newLeft = 0; // new-side lines still to read
  let at = 0; // new-side number of the next line
  for (const line of String(diffOutput).split('\n')) {
    if (oldLeft > 0 || newLeft > 0) {
      if (line[0] === '-') {
        oldLeft--;
      } else if (line[0] === '+') {
        newLeft--;
        if (file) {
          const ranges = changed.get(file);
          const last = ranges[ranges.length - 1];
          if (last && last[1] === at - 1) last[1] = at;
          else ranges.push([at, at]);
        }
        at++;
      } else if (line[0] === ' ' || line === '') {
        oldLeft--;
        newLeft--;
        at++;
      }
      continue;
    }
    if (line.startsWith('+++ ')) {
      const name = line.slice(4).replace(/\t$/, '');
      file = name === '/dev/null' ? null : name.replace(/^b\//, '');
      if (file && !changed.has(file)) changed.set(file, []);
      continue;
    }
    const hunk = line.match(/^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    if (hunk) {
      oldLeft = hunk[1] === undefined ? 1 : Number(hunk[1]);
      newLeft = hunk[3] === undefined ? 1 : Number(hunk[3]);
      at = Number(hunk[2]);
    }
  }
  return changed;
}

/** Changed lines of `<base>...<head>` in the repo at `repoDir`. */
function getChangedLines(repoDir, baseBranch, headRef = 'HEAD') {
  const rootDir = resolveRepoRoot(repoDir);
  const out = execFileSync(
    'git',
    [
      '-c', 'core.quotePath=false', 'diff', '-U0', '--inter-hunk-context=0', '-M', '--src-prefix=a/', '--dst-prefix=b/',
      '--no-color', '--no-ext-diff', '--end-of-options', `${baseBranch}...${headRef}`,
    ],
    { cwd: rootDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024 }
  );
  return parseChangedLines(out);
}

/**
 * The key of `changedLines` a report location names. A repo-relative path
 * is looked up as written. An absolute path loses the repo root, or, when
 * it lies outside the checkout (another clone, the root through a link), is
 * matched by its longest tail of two or more segments that is a changed
 * file. A bare file name is no match: `/usr/lib/foo/index.js` is not the
 * repo's `index.js`.
 */
function changedFileFor(file, changedLines, repoRoot) {
  if (!path.isAbsolute(file)) return changedLines.has(file) ? file : null;
  const root = repoRoot ? repoRoot.replace(/\/+$/, '') + '/' : null;
  if (root && file.startsWith(root)) {
    const rel = file.slice(root.length);
    return changedLines.has(rel) ? rel : null;
  }
  const parts = file.split('/').filter(Boolean);
  for (let i = 1; i < parts.length - 1; i++) {
    const tail = parts.slice(i).join('/');
    if (changedLines.has(tail)) return tail;
  }
  return null;
}

/**
 * An Existing finding whose `path:LINE` is on a line the branch's own diff
 * changed is introduced. One that names a file the branch changed and no
 * line cannot be placed, so it is rejected until it carries its line.
 */
function checkExistingOnChangedLines(existing, changedLines, errors, repoRoot) {
  for (const f of existing) {
    if (!f.file) continue;
    const key = changedFileFor(f.file, changedLines, repoRoot);
    const ranges = key ? changedLines.get(key) : [];
    if (ranges.length === 0) continue;
    if (!f.lines) {
      errors.push(
        `Existing: ${f.file} is a file this branch changed and the finding names no line; write it as \`path:LINE\` so it can be checked against the changed lines: "${f.line}"`
      );
      continue;
    }
    const [from, to = from] = f.lines.split('-').map(Number);
    if (ranges.some(([a, b]) => a <= to && from <= b)) {
      errors.push(
        `Existing: ${f.file}:${from} is on a line this branch changed, so the finding is introduced (list it under Introduced; to disagree, add \`Disputed: <argument>\`): "${f.line}"`
      );
    }
  }
}

function printHelp() {
  console.log(`Usage:
  # Determine gh pr create / gh pr edit flags:
  node ship-context.js flags [--body-file <path>] [--hard-stop none|unattended-blocked|attended-proceed] [--review-failed] [--title "<title>"] [--json]

  # Inspect <base>...<head> for gate scope, changed harness files, and nested AGENTS.md/CLAUDE.md:
  node ship-context.js diff-info --base <ref> [--head <ref>] [--repo <dir>] [--json]

  # Check a code-reviewer report's invariants (exit 1 on a mismatch: re-dispatch the reviewer):
  # --base <ref>: the PR base; an Existing finding on a line <ref>...HEAD changed is rejected
  # --previous <path>: an earlier code-reviewer report of the run (repeatable, in run order, first review first)
  # --code-review-candidates <n>: how many candidates the /code-review report given to the reviewer had
  node ship-context.js review-check --review-file <path> --base <ref> [--previous <path> ...] [--code-review-candidates <n>] [--json]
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
    let reviewFailed = false;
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
        } else if (a === '--review-failed') {
          reviewFailed = true;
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
      res = computePrFlags({ bodyMarkdown, hardStop, reviewFailed, title });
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
      if (info.emptyDiff) {
        console.log(
          `warning: empty diff — no files changed in ${baseBranch}...${headRef}; check --base and that the branch has commits`
        );
      }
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

  if (subcmd === 'review-check') {
    let reviewFile = null;
    const previousFiles = [];
    let baseBranch = null;
    let codeReviewCandidates = null;
    try {
      for (let i = 0; i < rest.length; i++) {
        const a = rest[i];
        if (a === '--json') continue;
        if (a === '--review-file') {
          reviewFile = requireFlagValue(rest, i, '--review-file');
          i++;
        } else if (a === '--previous') {
          previousFiles.push(requireFlagValue(rest, i, '--previous'));
          i++;
        } else if (a === '--base') {
          baseBranch = requireFlagValue(rest, i, '--base');
          i++;
        } else if (a === '--code-review-candidates') {
          const n = requireFlagValue(rest, i, '--code-review-candidates');
          if (!/^\d+$/.test(n)) throw new Error('--code-review-candidates requires a whole number');
          codeReviewCandidates = Number(n);
          i++;
        } else {
          throw new Error(`unknown argument ${a}`);
        }
      }
    } catch (err) {
      console.error(`Error: ${err.message}`);
      return 2;
    }
    if (!reviewFile) {
      console.error('Error: --review-file <path> is required');
      return 2;
    }
    if (!baseBranch) {
      console.error('Error: --base <ref> is required: pass the PR base, so an Existing finding on a line the branch changed is rejected');
      return 2;
    }
    if (!fs.existsSync(reviewFile)) {
      console.error(`Error: file not found: ${reviewFile}`);
      return 2;
    }
    for (const prev of previousFiles) {
      if (!fs.existsSync(prev)) {
        console.error(`Error: file not found: ${prev}`);
        return 2;
      }
    }
    let changedLines;
    let repoRoot;
    try {
      repoRoot = resolveRepoRoot(null);
      changedLines = getChangedLines(repoRoot, baseBranch);
    } catch (err) {
      console.error(`Error: could not diff ${baseBranch}...HEAD: ${err.message.split('\n')[0]}`);
      return 2;
    }
    const res = checkReview(fs.readFileSync(reviewFile, 'utf8'), {
      previous: previousFiles.map((f) => fs.readFileSync(f, 'utf8')),
      changedLines,
      repoRoot,
      codeReviewCandidates,
    });
    if (json) {
      console.log(JSON.stringify(res, null, 2));
    } else if (res.ok) {
      console.log(
        `OK: code-reviewer report passed (Fix loop: ${res.fixLoop}, ${res.introduced} introduced, ${res.existing} existing, ${res.disputed} disputed)`
      );
    } else {
      console.log(`MISMATCH: ${res.errors.length} code-reviewer report violation(s):`);
      for (const e of res.errors) console.log(`- ${e}`);
    }
    return res.ok ? 0 : 1;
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
  checkReview,
  parseFindingHead,
  carryRecord,
  parseChangedLines,
  getChangedLines,
  main,
};
