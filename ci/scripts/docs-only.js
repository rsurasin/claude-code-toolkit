'use strict';

/**
 * Is a diff docs only? Then nothing it changes can run or instruct an agent,
 * so the review doesn't ask for runtime verification. Anything unclear is
 * not docs only.
 */

const path = require('node:path');
const { execFileSync } = require('node:child_process');

// Not here, so never docs-only: .mdx carries JSX, .svg can carry script, and
// CODEOWNERS decides who must approve a change.
const DOCS_EXTS = new Set([
  '.md',
  '.txt',
  '.rst',
  '.adoc',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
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

const DOCS_BASENAMES = new Set([
  'LICENSE',
  'LICENSE.txt',
  'LICENSE.md',
  'NOTICE',
  'AUTHORS',
  'CHANGELOG',
]);

// Agent instruction files, in lower case.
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
  'review.md',
]);

// A symlink (120000) or gitlink (160000) is never docs-only, whatever its
// name: its target is outside the reviewed text.
const NON_DOCS_MODES = new Set(['120000', '160000']);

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

function hasDocsName(relPath) {
  const norm = relPath.replace(/\\/g, '/').replace(/^\.\//, '');
  const base = path.posix.basename(norm);
  // Build/CI/dependency manifests are code even if yaml/json/txt
  if (
    base.toLowerCase() === 'cmakelists.txt' ||
    /(?:requirements|constraints)[^/]*\.txt$/i.test(base) ||
    /(?:^|\/)requirements\/(?:.+\/)?[^/]+\.txt$/i.test(norm) ||
    /^(?:runtime|packages|apt|bindep)\.txt$/i.test(base)
  ) {
    return false;
  }
  if (
    DOCS_BASENAMES.has(base) ||
    /^LICENSE(?:-[A-Za-z0-9_-]+(?:\.\d+)*)?(?:\.(?:txt|md|rst|adoc))?$/i.test(base)
  ) {
    return true;
  }
  const ext = path.posix.extname(base).toLowerCase();
  return DOCS_EXTS.has(ext);
}

function isDocsOnlyFile(relPath) {
  const base = path.posix.basename(relPath.replace(/\\/g, '/'));
  return (
    hasDocsName(relPath) &&
    // A dotfile configures some tool, whatever its extension.
    !base.startsWith('.') &&
    // In lower case: a case-insensitive filesystem (macOS, Windows, WSL
    // under /mnt) loads claude.md or AGENTS.MD as the instruction file.
    !HARNESS_BASENAMES.has(base.toLowerCase()) &&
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

module.exports = {
  isAgentOrSkillPrompt,
  isDocsOnlyFile,
  parseRawDiff,
  isDocsOnlyEntry,
  MD_AS_CODE_CONFIG_RE,
  findMdAsCodeConfigs,
  isDocsOnlyDiff,
};
