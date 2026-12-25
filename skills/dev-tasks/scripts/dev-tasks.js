#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const DEFAULT_CATEGORIES = new Set([
  'features',
  'refactors',
  'fixes',
  'chores',
  'research',
]);

const STATUS_PATTERNS = [
  { state: 'in_progress', re: /^Status:\s+in progress$/ },
  { state: 'pr_open', re: /^Status:\s+PR open \(#(\d+)\)$/ },
  {
    state: 'merged_unreleased',
    re: /^Status:\s+merged to ([^\s(]+) \(([0-9a-f]{7})\), not released$/,
  },
  {
    state: 'released',
    re: /^Status:\s+released \(#(\d+),\s*(\d{4}-\d{2}-\d{2})\)$/,
  },
];

function getMainCheckoutForWorktree(dir) {
  try {
    const top = execFileSync('git', ['rev-parse', '--show-toplevel'], {
      cwd: dir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
    const rawCommon = execFileSync('git', ['rev-parse', '--git-common-dir'], {
      cwd: dir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
    if (!rawCommon) return null;
    const commonDir = path.resolve(dir, rawCommon);
    if (path.basename(commonDir) === '.git') {
      // As git prints it, with forward slashes on Windows too, to compare with `top`.
      const mainCheckout = path.dirname(commonDir).split(path.sep).join('/');
      if (mainCheckout && mainCheckout !== top && fs.existsSync(mainCheckout)) {
        return mainCheckout;
      }
    }
  } catch {
    // Not a git worktree or git unavailable
  }
  return null;
}

/** The checkout new task folders belong in: the main one, so removing a worktree never deletes them. */
function getTaskCheckout(repoDir, mainCheckout = getMainCheckoutForWorktree(repoDir)) {
  if (!mainCheckout) return repoDir;
  // `<dir>` of a bare repo at `<dir>/.git` looks like a main checkout and isn't
  // one. Folders already there are still read, so only new ones need this check.
  const isBare = execFileSync('git', ['rev-parse', '--is-bare-repository'], {
    cwd: mainCheckout,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
  return isBare === 'true' ? repoDir : mainCheckout;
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
    if (top) return top;
  } catch {
    // Allow non-git directories when scanning local task folders
  }
  return startDir;
}

function parseStatusLine(tasksContent) {
  const lines = tasksContent
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) {
    return { valid: true, state: 'in_progress', raw: null, implicit: true };
  }
  const statusIndices = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith('Status:')) {
      statusIndices.push(i);
    }
  }
  if (statusIndices.length === 0) {
    return { valid: true, state: 'in_progress', raw: null, implicit: true };
  }
  if (statusIndices.length > 1) {
    const lastStatus = lines[statusIndices[statusIndices.length - 1]];
    return {
      valid: false,
      state: 'invalid',
      raw: lastStatus,
      error: `Multiple Status: lines found (${statusIndices.length}); tasks.md must end with exactly one Status: line`,
    };
  }
  if (statusIndices[0] !== lines.length - 1) {
    const misplaced = lines[statusIndices[0]];
    return {
      valid: false,
      state: 'invalid',
      raw: misplaced,
      error: `Misplaced Status: line "${misplaced}" must be the last non-empty line of tasks.md`,
    };
  }
  const lastLine = lines[lines.length - 1];
  for (const { state, re } of STATUS_PATTERNS) {
    const m = lastLine.match(re);
    if (m) {
      if (state === 'pr_open') {
        return { valid: true, state, prNumber: Number(m[1]), raw: lastLine };
      }
      if (state === 'merged_unreleased') {
        return { valid: true, state, baseBranch: m[1], sha: m[2], raw: lastLine };
      }
      if (state === 'released') {
        return {
          valid: true,
          state,
          releasePr: Number(m[1]),
          releaseDate: m[2],
          raw: lastLine,
        };
      }
      return { valid: true, state, raw: lastLine };
    }
  }
  return {
    valid: false,
    state: 'invalid',
    raw: lastLine,
    error: `Invalid Status line "${lastLine}"`,
  };
}

function extractReleaseSteps(tasksContent) {
  const m = /^##\s+Release Steps\s*$/m.exec(tasksContent);
  if (!m) return [];
  const rest = tasksContent.slice(m.index + m[0].length);
  const nextHeading = /^##\s+/m.exec(rest);
  const block = (nextHeading ? rest.slice(0, nextHeading.index) : rest).trim();
  const steps = [];
  for (const line of block.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || /^Status:/i.test(t)) continue;
    // Skip completed checkboxes (`- [x] ...`, `* [X] ...`) and handed-off records
    if (/^(?:-|\*)\s*\[[xX]\]\s*/.test(t)) continue;
    if (/^(?:-|\*)\s+handed off to\b/i.test(t)) continue;
    // Skip "None", "- None", "* None", "- [ ] None", etc.
    if (/^(?:(?:-|\*)\s*(?:\[\s*\]\s*)?)?none\.?$/i.test(t)) continue;
    steps.push(t);
  }
  return steps;
}

function parseContextMetadata(contextContent) {
  const prOpenHistory = [];
  const prOpenRe = /status:\s*PR open \(#(\d+)\)/gi;
  let m;
  while ((m = prOpenRe.exec(contextContent)) !== null) {
    prOpenHistory.push(Number(m[1]));
  }

  // Pending release PR: most recent `release PR open (#N)` with no matching `release PR closed (#N)` after it
  const releaseEvents = [];
  const relRe = /release PR (open|closed) \(#(\d+)\)/gi;
  while ((m = relRe.exec(contextContent)) !== null) {
    releaseEvents.push({ kind: m[1].toLowerCase(), number: Number(m[2]) });
  }
  const closedSet = new Set();
  let pendingReleasePr = null;
  for (let i = releaseEvents.length - 1; i >= 0; i--) {
    const ev = releaseEvents[i];
    if (ev.kind === 'closed') {
      closedSet.add(ev.number);
    } else if (ev.kind === 'open' && !closedSet.has(ev.number)) {
      pendingReleasePr = ev.number;
      break;
    }
  }

  return { prOpenHistory, pendingReleasePr };
}

function isGitignoredDevTasks(repoDir) {
  try {
    execFileSync('git', ['check-ignore', '-q', '--', '.claude/dev/'], {
      cwd: repoDir,
      stdio: 'ignore',
    });
    return true;
  } catch (err) {
    // Exit 1 means git ran and the path is NOT ignored.
    if (err && err.status === 1) return false;
  }
  const giPath = path.join(repoDir, '.gitignore');
  if (!fs.existsSync(giPath)) return false;
  const content = fs.readFileSync(giPath, 'utf8');
  return content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .some((l) => l === '.claude/dev/' || l === '.claude/dev' || l === '.claude/' || l === '.claude');
}

function scanDevRoot(rootDir, currentCheckout = rootDir) {
  const devRoot = path.join(rootDir, '.claude', 'dev');
  if (!fs.existsSync(devRoot)) {
    return { exists: false, folders: [] };
  }

  const candidateDirs = [];
  for (const entry of fs.readdirSync(devRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const firstLevel = path.join(devRoot, entry.name);
    // Legacy flat folder if it directly contains tasks.md, plan.md, or context.md
    const hasDirectFiles =
      fs.existsSync(path.join(firstLevel, 'tasks.md')) ||
      fs.existsSync(path.join(firstLevel, 'plan.md')) ||
      fs.existsSync(path.join(firstLevel, 'context.md'));
    if (hasDirectFiles) {
      candidateDirs.push({ category: null, name: entry.name, absPath: firstLevel });
      continue;
    }
    // Category folder: scan children
    for (const child of fs.readdirSync(firstLevel, { withFileTypes: true })) {
      if (!child.isDirectory()) continue;
      candidateDirs.push({
        category: entry.name,
        name: child.name,
        absPath: path.join(firstLevel, child.name),
      });
    }
  }

  const folders = [];
  for (const dir of candidateDirs) {
    const relPath = path.relative(rootDir, dir.absPath).replace(/\\/g, '/');
    const tasksPath = path.join(dir.absPath, 'tasks.md');
    const contextPath = path.join(dir.absPath, 'context.md');
    const planPath = path.join(dir.absPath, 'plan.md');

    const missingFiles = [];
    if (!fs.existsSync(planPath)) missingFiles.push('plan.md');
    if (!fs.existsSync(contextPath)) missingFiles.push('context.md');
    if (!fs.existsSync(tasksPath)) missingFiles.push('tasks.md');

    const tasksContent = fs.existsSync(tasksPath)
      ? fs.readFileSync(tasksPath, 'utf8')
      : '';
    const contextContent = fs.existsSync(contextPath)
      ? fs.readFileSync(contextPath, 'utf8')
      : '';

    const status = parseStatusLine(tasksContent);
    const releaseSteps = extractReleaseSteps(tasksContent);
    const { prOpenHistory, pendingReleasePr } = parseContextMetadata(contextContent);

    const ghMatch = dir.name.match(/(?:^|-)gh-(\d+)-/);
    const issueNumber = ghMatch ? Number(ghMatch[1]) : null;

    folders.push({
      relPath,
      // What to print: a relative path would read as one in the current checkout.
      location: rootDir === currentCheckout ? relPath : dir.absPath.replace(/\\/g, '/'),
      category: dir.category,
      name: dir.name,
      issueNumber,
      missingFiles,
      status,
      releaseSteps,
      prOpenHistory,
      pendingReleasePr,
    });
  }

  return { exists: true, folders };
}

/**
 * Scan .claude/dev/ (both category layout and legacy flat layout).
 * When invoked from a linked git worktree, merges task folders from both the
 * worktree and the main checkout (via --git-common-dir) so creating a folder
 * in the worktree never hides unreleased folders in the main checkout.
 */
function scanDevTasks(repoDir) {
  const primary = scanDevRoot(repoDir);
  const mainCheckout = getMainCheckoutForWorktree(repoDir);
  const mainScan = mainCheckout ? scanDevRoot(mainCheckout, repoDir) : { exists: false, folders: [] };

  // New folders go to `taskCheckout`, which can be on another branch than this
  // one. A worktree that still holds folders of its own is checked as well.
  const taskCheckout = getTaskCheckout(repoDir, mainCheckout);
  const written = primary.exists ? new Set([taskCheckout, repoDir]) : [taskCheckout];
  const notIgnoredIn = [...written].filter((dir) => !isGitignoredDevTasks(dir));
  const result = { taskCheckout, gitignored: notIgnoredIn.length === 0, notIgnoredIn };
  if (!primary.exists && !mainScan.exists) {
    return { exists: false, ...result, folders: [] };
  }

  const byRelPath = new Map();
  for (const folder of mainScan.folders) {
    byRelPath.set(folder.relPath, folder);
  }
  for (const folder of primary.folders) {
    byRelPath.set(folder.relPath, folder);
  }

  const folders = [...byRelPath.values()].sort((a, b) => a.relPath.localeCompare(b.relPath));
  return { exists: true, ...result, folders };
}

function getRepoOriginSlug(repoDir) {
  try {
    const url = execFileSync('git', ['remote', 'get-url', 'origin'], {
      cwd: repoDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
    const m = url.match(/github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?$/i);
    return m ? m[1].toLowerCase() : null;
  } catch {
    return null;
  }
}

function parseSameRepoIssueNumber(entry, currentRepoSlug) {
  if (typeof entry === 'number') {
    return Number.isInteger(entry) && entry > 0 ? entry : null;
  }
  if (typeof entry === 'string') {
    const m = entry.trim().match(/^#?(\d+)$/);
    return m ? Number(m[1]) : null;
  }
  if (entry && typeof entry === 'object') {
    let entryRepoSlug = null;
    if (typeof entry.repository === 'string') {
      entryRepoSlug = entry.repository.trim().toLowerCase();
    } else if (entry.repository && typeof entry.repository === 'object') {
      if (typeof entry.repository.nameWithOwner === 'string') {
        entryRepoSlug = entry.repository.nameWithOwner.trim().toLowerCase();
      } else if (
        entry.repository.owner &&
        typeof entry.repository.owner.login === 'string' &&
        typeof entry.repository.name === 'string'
      ) {
        entryRepoSlug = `${entry.repository.owner.login}/${entry.repository.name}`.toLowerCase();
      }
    } else if (typeof entry.url === 'string') {
      const um = entry.url.match(/github\.com\/([^/]+\/[^/]+)\/issues\/\d+/i);
      if (um) entryRepoSlug = um[1].toLowerCase();
    }
    if (entryRepoSlug && currentRepoSlug && entryRepoSlug !== currentRepoSlug) {
      return null;
    }
    if (
      typeof entry.number === 'number' &&
      Number.isInteger(entry.number) &&
      entry.number > 0
    ) {
      return entry.number;
    }
    if (typeof entry.number === 'string' && /^\d+$/.test(entry.number.trim())) {
      return Number(entry.number.trim());
    }
  }
  return null;
}

/**
 * Map merged PRs to dev-tasks folders following Release closeout step 1 priority:
 * 1. gh-<N>- in headRefName matches folder gh-<N>-
 * 2. same-repo issue in closesIssues matches folder gh-<N>-
 * 3. folder's context.md Session Log has `status: PR open (#<pr.number>)`
 */
function mapPrsToFolders(repoDir, prs, integrationBranch = null) {
  const scan = scanDevTasks(repoDir);
  const folders = scan.folders;
  const currentRepoSlug = getRepoOriginSlug(repoDir);

  const mapped = [];
  const unmappedPrs = [];
  const ambiguousPrs = [];
  const matchedFolderPaths = new Set();

  for (const pr of prs) {
    let matches = [];
    let matchedBy = null;

    // 1. Branch name gh-<N>-
    const branchMatch = (pr.headRefName || '').match(/(?:^|\/|-)gh-(\d+)-/);
    if (branchMatch) {
      const n = Number(branchMatch[1]);
      matches = folders.filter((f) => f.issueNumber === n);
      if (matches.length > 0) matchedBy = `branch gh-${n}-`;
    }

    // 2. Closed same-repo issue numbers
    if (matches.length === 0 && Array.isArray(pr.closesIssues) && pr.closesIssues.length > 0) {
      const issueSet = new Set(
        pr.closesIssues
          .map((item) => parseSameRepoIssueNumber(item, currentRepoSlug))
          .filter((n) => n !== null)
      );
      if (issueSet.size > 0) {
        matches = folders.filter((f) => f.issueNumber !== null && issueSet.has(f.issueNumber));
        if (matches.length > 0) matchedBy = 'closed issue';
      }
    }

    // 3. Session Log `status: PR open (#<pr.number>)`
    if (matches.length === 0) {
      matches = folders.filter((f) => f.prOpenHistory.includes(Number(pr.number)));
      if (matches.length > 0) matchedBy = `Session Log PR open (#${pr.number})`;
    }

    if (matches.length === 0) {
      unmappedPrs.push({
        number: pr.number,
        title: pr.title || '',
        headRefName: pr.headRefName || '',
        reason: 'no task folder, release steps unknown',
      });
    } else if (matches.length > 1) {
      ambiguousPrs.push({
        number: pr.number,
        title: pr.title || '',
        folders: matches.map((f) => f.location),
      });
    } else {
      const folder = matches[0];
      matchedFolderPaths.add(folder.relPath);
      mapped.push({
        prNumber: pr.number,
        title: pr.title || '',
        matchedBy,
        folder: folder.location,
        releaseSteps: folder.releaseSteps,
        status: folder.status.raw || 'Status: in progress',
      });
    }
  }

  const unmappedUnreleasedFolders = folders
    .filter((f) => {
      if (f.status.state !== 'merged_unreleased') return false;
      if (integrationBranch && f.status.baseBranch !== integrationBranch) return false;
      return !matchedFolderPaths.has(f.relPath);
    })
    .map((f) => ({
      folder: f.location,
      status: f.status.raw,
    }));

  return {
    mapped,
    unmappedPrs,
    ambiguousPrs,
    unmappedUnreleasedFolders,
  };
}

/**
 * Deterministically build and validate a new dev-tasks folder path. It is
 * relative, or absolute when `root` names the checkout it belongs in.
 */
function buildFolderPath({ category, slug, issue = null, date = null, root = null }) {
  const errors = [];
  if (!category || !/^[a-z0-9-]+$/.test(category)) {
    errors.push(`Invalid category "${category}" (expected kebab-case, e.g. features, fixes, refactors, chores, research)`);
  }
  if (!slug || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    errors.push(`Invalid slug "${slug}" (must be lowercase kebab-case [a-z0-9-])`);
  }
  let issueSegment = '';
  if (issue !== null && issue !== undefined && issue !== '') {
    if (!/^\d+$/.test(String(issue))) {
      errors.push(`Invalid issue number "${issue}" (digits only)`);
    } else {
      issueSegment = `gh-${issue}-`;
    }
  }
  const utcDate = date || new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(utcDate)) {
    errors.push(`Invalid date "${utcDate}" (expected YYYY-MM-DD)`);
  }
  if (errors.length > 0) {
    return { ok: false, folderPath: null, errors };
  }
  const nonDefaultCategory = !DEFAULT_CATEGORIES.has(category);
  return {
    ok: true,
    folderPath: `${root ? `${root}/` : ''}.claude/dev/${category}/${utcDate}-${issueSegment}${slug}/`,
    nonDefaultCategory,
    errors: [],
  };
}

function printHelp() {
  console.log(`Usage:
  node dev-tasks.js status [--repo <dir>] [--json]
  node dev-tasks.js map-prs --prs-json <path|-> [--repo <dir>] [--integration <branch>] [--json]
  node dev-tasks.js folder-path --category <cat> --slug <slug> [--issue <N>] [--date YYYY-MM-DD] [--json]

In a linked git worktree, folder-path prints an absolute path in the main
checkout, where task folders live. status and map-prs print a relative path for
a folder in the current checkout, and an absolute one for a folder in the main
checkout.

map-prs input JSON format:
  Array of { number, title, headRefName, closesIssues } objects.
  closesIssues elements may be integers (31), "#N" strings ("#31"), or
  gh issue objects ({ number: 31 }); cross-repo refs (e.g. "other/lib#12")
  are skipped.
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

  if (subcmd === 'status') {
    let repoDir = null;
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] === '--json') continue;
      if (rest[i] === '--repo') repoDir = rest[++i];
      else {
        console.error(`Error: unknown argument ${rest[i]}`);
        return 2;
      }
    }
    try {
      repoDir = resolveRepoRoot(repoDir);
    } catch (err) {
      console.error(`Error: ${err.message}`);
      return 2;
    }
    const scan = scanDevTasks(repoDir);
    const invalid = scan.folders.filter((f) => !f.status.valid);
    if (json) {
      console.log(JSON.stringify(scan, null, 2));
    } else {
      const elsewhere = scan.taskCheckout !== repoDir;
      const fix = scan.notIgnoredIn
        .map((dir) => (elsewhere ? `${dir}/.gitignore` : '.gitignore'))
        .join(' and ');
      console.log(`.claude/dev/ gitignored: ${scan.gitignored ? 'yes' : `NO (add .claude/dev/ to ${fix})`}`);
      if (elsewhere) console.log(`Main checkout, where task folders live: ${scan.taskCheckout}`);
      if (!scan.exists || scan.folders.length === 0) {
        console.log('Task folders: none');
      } else {
        const openOrUnreleased = scan.folders.filter(
          (f) => f.status.state === 'pr_open' || f.status.state === 'merged_unreleased'
        );
        console.log(`Total folders: ${scan.folders.length} (PR open / merged unreleased: ${openOrUnreleased.length})`);
        for (const f of scan.folders) {
          const steps = f.releaseSteps.length > 0 ? ` | release steps: ${f.releaseSteps.length}` : '';
          const relPr = f.pendingReleasePr ? ` | pending release PR: #${f.pendingReleasePr}` : '';
          const err = !f.status.valid ? ` | INVALID: ${f.status.error}` : '';
          console.log(`- ${f.location}: ${f.status.raw || 'Status: in progress (implicit)'}${steps}${relPr}${err}`);
        }
      }
    }
    return invalid.length > 0 ? 1 : 0;
  }

  if (subcmd === 'map-prs') {
    let repoDir = null;
    let prsJson = null;
    let integration = null;
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i];
      if (a === '--json') continue;
      if (a === '--repo') repoDir = rest[++i];
      else if (a === '--prs-json') prsJson = rest[++i];
      else if (a === '--integration') integration = rest[++i];
      else {
        console.error(`Error: unknown argument ${a}`);
        return 2;
      }
    }
    if (!prsJson) {
      console.error('Error: --prs-json <path|-> is required');
      return 2;
    }
    try {
      repoDir = resolveRepoRoot(repoDir);
    } catch (err) {
      console.error(`Error: ${err.message}`);
      return 2;
    }
    let prs;
    try {
      const raw = prsJson === '-' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(prsJson, 'utf8');
      prs = JSON.parse(raw);
      if (!Array.isArray(prs)) throw new Error('Expected a JSON array of PR objects');
    } catch (err) {
      console.error(`Error parsing PR JSON: ${err.message}`);
      return 2;
    }

    const res = mapPrsToFolders(repoDir, prs, integration);
    if (json) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(`Mapped PRs: ${res.mapped.length}`);
      for (const m of res.mapped) {
        console.log(`- #${m.prNumber} -> ${m.folder} (via ${m.matchedBy}; ${m.releaseSteps.length} release step(s))`);
      }
      if (res.unmappedPrs.length > 0) {
        console.log(`Unmapped PRs (${res.unmappedPrs.length}):`);
        for (const u of res.unmappedPrs) console.log(`- #${u.number}: ${u.reason}`);
      }
      if (res.ambiguousPrs.length > 0) {
        console.log(`Ambiguous PRs (${res.ambiguousPrs.length}):`);
        for (const a of res.ambiguousPrs) console.log(`- #${a.number}: matched ${a.folders.join(', ')}`);
      }
      if (res.unmappedUnreleasedFolders.length > 0) {
        console.log(`Unmapped unreleased folders (${res.unmappedUnreleasedFolders.length}):`);
        for (const f of res.unmappedUnreleasedFolders) console.log(`- ${f.folder} (${f.status})`);
      }
    }
    return 0;
  }

  if (subcmd === 'folder-path') {
    let category = null;
    let slug = null;
    let issue = null;
    let date = null;
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i];
      if (a === '--json') continue;
      if (a === '--category') category = rest[++i];
      else if (a === '--slug') slug = rest[++i];
      else if (a === '--issue') issue = rest[++i];
      else if (a === '--date') date = rest[++i];
      else {
        console.error(`Error: unknown argument ${a}`);
        return 2;
      }
    }
    const here = resolveRepoRoot();
    const taskCheckout = getTaskCheckout(here);
    const root = taskCheckout === here ? null : taskCheckout;
    const res = buildFolderPath({ category, slug, issue, date, root });
    if (json) {
      console.log(JSON.stringify(res, null, 2));
    } else if (res.ok) {
      console.log(res.folderPath);
    } else {
      for (const e of res.errors) console.error(`- ${e}`);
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
  resolveRepoRoot,
  parseStatusLine,
  extractReleaseSteps,
  parseContextMetadata,
  scanDevTasks,
  mapPrsToFolders,
  buildFolderPath,
  main,
};
