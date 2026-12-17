'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const {
  DOCS_ONLY_INAPPLICABLE_GATES,
  isHarnessFile,
  isAgentOrSkillPrompt,
  isNonCodeFile,
  isDocsOnlyFile,
  parseRawDiff,
  isDocsOnlyEntry,
  computePrFlags,
  inspectDiff,
  checkReview,
  parseFindingHead,
  parseChangedLines,
  getChangedLines,
  main: shipContextMain,
} = require('./ship-context');

// --- ship-context tests ---

test('computePrFlags: normal clean PR needs no draft and no label', () => {
  const res = computePrFlags({
    bodyMarkdown: '**Needs human review:** nothing beyond a normal review\n',
    hardStop: 'none',
    title: 'feat(slug): cap length at 60',
  });
  assert.equal(res.draft, false);
  assert.equal(res.blockedPrefix, false);
  assert.equal(res.needsHumanReviewLabel, false);
  assert.deepEqual(res.createFlags, []);
  assert.deepEqual(res.editLabelFlag, ['--remove-label', 'needs-human-review']);
  assert.equal(res.title, 'feat(slug): cap length at 60');
});

test('computePrFlags: unattended hard stop produces [BLOCKED] draft with label', () => {
  const res = computePrFlags({
    bodyMarkdown: '**Needs human review:** failing test on main\n',
    hardStop: 'unattended-blocked',
    title: 'feat(slug): cap length at 60',
  });
  assert.equal(res.draft, true);
  assert.equal(res.blockedPrefix, true);
  assert.equal(res.needsHumanReviewLabel, true);
  assert.deepEqual(res.createFlags, ['--draft', '--label', 'needs-human-review']);
  assert.equal(res.title, '[BLOCKED] feat(slug): cap length at 60');
});

test('computePrFlags: attended proceed produces draft WITHOUT [BLOCKED] and WITH label', () => {
  const res = computePrFlags({
    bodyMarkdown: '**Needs human review:** tests failing, author chose to proceed\n',
    hardStop: 'attended-proceed',
    title: 'feat(slug): cap length at 60',
  });
  assert.equal(res.draft, true);
  assert.equal(res.blockedPrefix, false);
  assert.equal(res.needsHumanReviewLabel, true);
  assert.deepEqual(res.createFlags, ['--draft', '--label', 'needs-human-review']);
  assert.equal(res.title, 'feat(slug): cap length at 60');
});

test('computePrFlags: existing critical security (not a hard stop) opens ready PR with label', () => {
  const res = computePrFlags({
    bodyMarkdown:
      '**Needs human review:** an existing issue needs your attention, details in the ship report\n',
    hardStop: 'none',
    title: 'feat: add banner',
  });
  assert.equal(res.draft, false);
  assert.equal(res.blockedPrefix, false);
  assert.equal(res.needsHumanReviewLabel, true);
  assert.deepEqual(res.createFlags, ['--label', 'needs-human-review']);
});

test('computePrFlags: --review-failed requires a hard-stop mode and never returns draft: no', () => {
  assert.throws(
    () =>
      computePrFlags({
        bodyMarkdown: '**Needs human review:** independent review failed twice\n',
        hardStop: 'none',
        reviewFailed: true,
        title: 'feat: add banner',
      }),
    /--review-failed is a hard stop/
  );
  assert.equal(shipContextMain(['flags', '--review-failed']), 2);

  const unattended = computePrFlags({
    bodyMarkdown: '**Needs human review:** independent review failed twice\n',
    hardStop: 'unattended-blocked',
    reviewFailed: true,
    title: 'feat: add banner',
  });
  assert.equal(unattended.draft, true);
  assert.equal(unattended.blockedPrefix, true);
  assert.equal(unattended.title, '[BLOCKED] feat: add banner');
  assert.deepEqual(unattended.createFlags, ['--draft', '--label', 'needs-human-review']);

  const attended = computePrFlags({
    bodyMarkdown: '**Needs human review:** independent review failed twice\n',
    hardStop: 'attended-proceed',
    reviewFailed: true,
    title: 'feat: add banner',
  });
  assert.equal(attended.draft, true);
  assert.equal(attended.blockedPrefix, false);
  assert.equal(attended.title, 'feat: add banner');
});

test('inspectDiff: detects gate scope, harness files, and nested AGENTS.md for tests', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ship-ctx-git-'));
  try {
    const git = (args) => execFileSync('git', args, { cwd: tmp, stdio: 'pipe' });
    git(['init', '-b', 'main']);
    git(['config', 'user.email', 'test@example.com']);
    git(['config', 'user.name', 'Test']);

    fs.mkdirSync(path.join(tmp, 'packages/api/src'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'packages/web/src'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'AGENTS.md'), 'Run npm run test:root\n');
    fs.writeFileSync(path.join(tmp, 'packages/api/AGENTS.md'), 'Run npm run test:api\n');
    fs.writeFileSync(path.join(tmp, 'packages/web/AGENTS.md'), 'Run npm run test:web\n');
    fs.writeFileSync(path.join(tmp, 'packages/api/src/index.js'), 'module.exports = 1;\n');
    fs.writeFileSync(path.join(tmp, 'README.md'), '# Repo\n');
    git(['add', '.']);
    git(['commit', '-m', 'chore: init']);

    // Empty diff (wrong base or no commits yet): flagged, never docs-only
    const emptyInfo = inspectDiff(tmp, 'main');
    assert.equal(emptyInfo.emptyDiff, true);
    assert.equal(emptyInfo.gateScope, 'full');
    const logs = [];
    const origLog = console.log;
    console.log = (msg) => logs.push(String(msg));
    try {
      assert.equal(shipContextMain(['diff-info', '--base', 'main', '--repo', tmp]), 0);
    } finally {
      console.log = origLog;
    }
    assert.ok(
      logs.some((l) => l.startsWith('warning: empty diff')),
      `Expected an empty-diff warning, got: ${logs.join(' | ')}`
    );

    // Docs-only branch
    git(['checkout', '-b', 'docs/readme']);
    fs.writeFileSync(path.join(tmp, 'README.md'), '# Repo\nUpdated\n');
    git(['add', 'README.md']);
    git(['commit', '-m', 'docs: update readme']);
    const docsInfo = inspectDiff(tmp, 'main');
    assert.equal(docsInfo.gateScope, 'docs-only');
    assert.deepEqual(docsInfo.changedHarnessFiles, []);
    assert.deepEqual(docsInfo.instructionFilesForTests, ['AGENTS.md']);

    // Code + harness branch under packages/api/
    git(['checkout', 'main']);
    git(['checkout', '-b', 'feat/api-change']);
    fs.writeFileSync(path.join(tmp, 'packages/api/src/index.js'), 'module.exports = 2;\n');
    fs.writeFileSync(path.join(tmp, 'AGENTS.md'), 'Run npm run test:root\n# note\n');
    git(['add', 'packages/api/src/index.js', 'AGENTS.md']);
    git(['commit', '-m', 'feat(api): bump export']);

    const apiInfo = inspectDiff(tmp, 'main');
    assert.equal(apiInfo.gateScope, 'full');
    assert.deepEqual(apiInfo.changedHarnessFiles, ['AGENTS.md']);
    assert.deepEqual(apiInfo.instructionFilesForTests, [
      'AGENTS.md',
      'packages/api/AGENTS.md',
    ]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// Each skill ships self-contained, so these tables and isHarnessFile are copied
// from pr-description's scripts rather than imported. Fail when the copies drift.
test('sync: shared tables, isHarnessFile, and extractNeedsHumanReview match pr-description copies', () => {
  const prDir = path.join(__dirname, '..', '..', 'pr-description', 'scripts');
  const prBody = require(path.join(prDir, 'check-pr-body'));
  const prRisk = require(path.join(prDir, 'verify-risk-level'));
  const shipContext = require('./ship-context');

  assert.equal(shipContext.isHarnessFile.toString(), prBody.isHarnessFile.toString());
  assert.equal(
    shipContext.isAgentOrSkillPrompt.toString(),
    prBody.isAgentOrSkillPrompt.toString()
  );
  assert.equal(shipContext.isNonCodeFile.toString(), prBody.isNonCodeFile.toString());
  assert.equal(shipContext.isDocsOnlyFile.toString(), prBody.isDocsOnlyFile.toString());
  assert.equal(shipContext.parseRawDiff.toString(), prBody.parseRawDiff.toString());
  assert.equal(shipContext.isDocsOnlyEntry.toString(), prBody.isDocsOnlyEntry.toString());
  assert.equal(shipContext.isDocsOnlyDiff.toString(), prBody.isDocsOnlyDiff.toString());
  assert.equal(
    shipContext.findMdAsCodeConfigs.toString(),
    prBody.findMdAsCodeConfigs.toString()
  );
  assert.equal(
    shipContext.MD_AS_CODE_CONFIG_RE.toString(),
    prBody.MD_AS_CODE_CONFIG_RE.toString()
  );
  assert.deepEqual([...shipContext.HARNESS_BASENAMES], [...prBody.HARNESS_BASENAMES]);
  assert.deepEqual([...shipContext.NON_DOCS_MODES], [...prBody.NON_DOCS_MODES]);
  // The functions above read these tables, so compare their contents too
  assert.deepEqual([...shipContext.NON_CODE_EXTS], [...prBody.NON_CODE_EXTS]);
  assert.deepEqual([...shipContext.NON_CODE_BASENAMES], [...prBody.NON_CODE_BASENAMES]);
  assert.deepEqual(
    [...shipContext.DOCS_ONLY_EXCLUDED_EXTS],
    [...prBody.DOCS_ONLY_EXCLUDED_EXTS]
  );
  assert.deepEqual(
    [...shipContext.DOCS_ONLY_EXCLUDED_BASENAMES],
    [...prBody.DOCS_ONLY_EXCLUDED_BASENAMES]
  );
  // Every gate diff-info marks inapplicable must be one the rubric accepts inapplicable N/A on
  for (const gate of shipContext.DOCS_ONLY_INAPPLICABLE_GATES) {
    assert.ok(prRisk.INAPPLICABLE_ALLOWED_DIMENSIONS.has(gate), `rubric rejects N/A on ${gate}`);
  }
  assert.equal(
    shipContext.extractNeedsHumanReview.toString(),
    prBody.extractNeedsHumanReview.toString()
  );
  assert.equal(shipContext.carryRecord.toString(), prBody.carryRecord.toString());
  assert.equal(shipContext.parseFindingHead.toString(), prBody.parseFindingHead.toString());
});

test('ship-context: treats requirements.txt and CMakeLists.txt as code and handles nested/renamed harness files from subdir', () => {
  assert.equal(isNonCodeFile('requirements.txt'), false);
  assert.equal(isNonCodeFile('requirements-dev.txt'), false);
  assert.equal(isNonCodeFile('CMakeLists.txt'), false);
  assert.equal(isNonCodeFile('docs/notes.txt'), true);
  assert.equal(isHarnessFile('packages/api/.claude/rules/testing.md'), true);
  assert.equal(isHarnessFile('.clinerules/rule.md'), true);
  assert.equal(isHarnessFile('.golangci.toml'), true);
  assert.equal(isHarnessFile('tslint.json'), true);
  assert.equal(isHarnessFile('rustfmt.toml'), true);

  // Empty Needs human review line before next heading must not capture the heading
  const emptyNhr = computePrFlags({
    bodyMarkdown: '**Needs human review:**\n\n### Unresolved findings\nNone\n',
    hardStop: 'none',
    title: 'feat: test',
  });
  assert.equal(emptyNhr.needsHumanReviewLine, null);
  assert.equal(emptyNhr.needsHumanReviewLabel, true);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ship-ctx-subdir-'));
  try {
    const git = (args) => execFileSync('git', args, { cwd: tmp, stdio: 'pipe' });
    git(['init', '-b', 'main']);
    git(['config', 'user.email', 'test@example.com']);
    git(['config', 'user.name', 'Test']);
    fs.mkdirSync(path.join(tmp, 'packages/api'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'AGENTS.md'), '# root\n');
    fs.writeFileSync(path.join(tmp, 'packages/api/AGENTS.md'), '# api\n');
    fs.writeFileSync(path.join(tmp, 'requirements.txt'), 'flask==3.0.0\n');
    git(['add', '.']);
    git(['commit', '-m', 'chore: init']);

    git(['checkout', '-b', 'feat/deps-and-move']);
    fs.writeFileSync(path.join(tmp, 'requirements.txt'), 'flask==3.1.0\n');
    fs.mkdirSync(path.join(tmp, 'docs'), { recursive: true });
    git(['mv', 'AGENTS.md', 'docs/moved.md']);
    git(['add', 'requirements.txt']);
    git(['commit', '-m', 'chore: bump flask and move agents']);

    // Passing a subdirectory still resolves repo root and detects renamed AGENTS.md + requirements.txt
    const info = inspectDiff(path.join(tmp, 'packages/api'), 'main');
    assert.equal(info.gateScope, 'full');
    assert.ok(info.changedHarnessFiles.includes('AGENTS.md'));

    // CLI main() tests for diff-info and flags
    const bodyPath = path.join(tmp, 'body.md');
    fs.writeFileSync(bodyPath, '**Needs human review:** nothing beyond a normal review\n');
    assert.equal(
      shipContextMain(['flags', '--body-file', bodyPath, '--hard-stop', 'none', '--title', 'feat: ok', '--json']),
      0
    );
    assert.equal(
      shipContextMain(['diff-info', '--base', 'main', '--repo', path.join(tmp, 'packages/api'), '--json']),
      0
    );
    assert.equal(
      shipContextMain(['diff-info', '--base', 'main', '--repo', path.join(tmp, 'missing-dir')]),
      2
    );
    assert.equal(shipContextMain(['diff-info', '--base', 'main', '--repo', os.tmpdir()]), 2);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('ship-context: supports --head for release ranges and detects expanded lint configs', () => {
  assert.equal(isHarnessFile('.swiftlint.yml'), true);
  assert.equal(isHarnessFile('.pre-commit-config.yaml'), true);
  assert.equal(isHarnessFile('.clang-tidy'), true);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ship-ctx-head-'));
  try {
    const git = (args) => execFileSync('git', args, { cwd: tmp, stdio: 'pipe' });
    git(['init', '-b', 'main']);
    git(['config', 'user.email', 'test@example.com']);
    git(['config', 'user.name', 'Test']);
    fs.writeFileSync(path.join(tmp, 'AGENTS.md'), '# root\n');
    fs.writeFileSync(path.join(tmp, 'README.md'), '# hi\n');
    git(['add', '.']);
    git(['commit', '-m', 'chore: init']);

    git(['checkout', '-b', 'dev']);
    fs.writeFileSync(path.join(tmp, 'README.md'), '# updated\n');
    git(['add', 'README.md']);
    git(['commit', '-m', 'docs: update readme']);

    git(['checkout', '-b', 'feat/other']);
    fs.writeFileSync(path.join(tmp, 'AGENTS.md'), '# root\n- extra\n');
    git(['add', 'AGENTS.md']);
    git(['commit', '-m', 'docs: edit agents']);

    const releaseInfo = inspectDiff(tmp, 'main', 'dev');
    assert.deepEqual(releaseInfo.changedHarnessFiles, []);
    assert.equal(releaseInfo.gateScope, 'docs-only');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('ship-context: rejects empty, missing, or flag-like values for value flags (exit 2)', () => {
  assert.throws(() => computePrFlags({ hardStop: '' }), /Invalid --hard-stop/);
  assert.equal(shipContextMain(['flags', '--hard-stop', '', '--title', 'feat: x']), 2);
  assert.equal(shipContextMain(['flags', '--hard-stop']), 2);
  assert.equal(shipContextMain(['flags', '--hard-stop', '--title', 'feat: x']), 2);
  assert.equal(shipContextMain(['flags', '--title', '']), 2);
  assert.equal(shipContextMain(['flags', '--body-file', '']), 2);
  assert.equal(shipContextMain(['flags', '--body-file', '--hard-stop', 'none']), 2);
  assert.equal(shipContextMain(['diff-info', '--base', '']), 2);
  assert.equal(shipContextMain(['diff-info', '--base', '--head', 'HEAD']), 2);
});

test('ship-context: handles wrapped Needs human review line, expanded lint configs, and existing-PR hard stop', () => {
  const wrapped = computePrFlags({
    bodyMarkdown: '**Needs human review:** nothing beyond a normal\nreview\n\n### Unresolved findings\nNone\n',
    hardStop: 'none',
    title: 'feat: wrapped line',
  });
  assert.equal(wrapped.needsHumanReviewLine, 'nothing beyond a normal review');
  assert.equal(wrapped.needsHumanReviewLabel, false);
  assert.deepEqual(wrapped.createFlags, []);
  assert.deepEqual(wrapped.editLabelFlag, ['--remove-label', 'needs-human-review']);
  assert.equal(wrapped.existingPrReadyUndo, false);
  assert.equal(wrapped.existingPrReadyAction, 'ready');

  const hardStopExisting = computePrFlags({
    bodyMarkdown: '**Needs human review:** failing test on branch\n',
    hardStop: 'unattended-blocked',
    title: 'feat: existing pr',
  });
  assert.equal(hardStopExisting.draft, true);
  assert.equal(hardStopExisting.existingPrReadyUndo, true);
  assert.equal(hardStopExisting.existingPrReadyAction, 'undo');
  assert.equal(hardStopExisting.title, '[BLOCKED] feat: existing pr');
  assert.deepEqual(hardStopExisting.editLabelFlag, ['--add-label', 'needs-human-review']);

  // Clearing a [BLOCKED] draft strips [BLOCKED] AND requests `gh pr ready`
  const clearedBlocked = computePrFlags({
    bodyMarkdown: '**Needs human review:** nothing beyond a normal review\n',
    hardStop: 'none',
    title: '[BLOCKED] feat: existing pr',
  });
  assert.equal(clearedBlocked.draft, false);
  assert.equal(clearedBlocked.title, 'feat: existing pr');
  assert.equal(clearedBlocked.existingPrReadyAction, 'ready');

  for (const lintFile of [
    '.markdownlint-cli2.yaml',
    '.jshintrc',
    '.eslintignore',
    '.oxlintrc.json',
    'stylelint.config.ts',
    '.rubocop_todo.yml',
  ]) {
    assert.equal(isHarnessFile(lintFile), true, `Expected harness file: ${lintFile}`);
  }
  // Shared project manifest pyproject.toml is not unconditionally treated as lint config
  assert.equal(isHarnessFile('pyproject.toml'), false);

  // Empty diff must NOT report "Skipped — docs-only diff"
  const tmpEmpty = fs.mkdtempSync(path.join(os.tmpdir(), 'ship-ctx-empty-'));
  try {
    const git = (args) => execFileSync('git', args, { cwd: tmpEmpty, stdio: 'pipe' });
    git(['init', '-b', 'main']);
    git(['config', 'user.email', 'test@example.com']);
    git(['config', 'user.name', 'Test']);
    fs.writeFileSync(path.join(tmpEmpty, 'app.js'), '1;\n');
    git(['add', 'app.js']);
    git(['commit', '-m', 'chore: init']);
    const emptyInfo = inspectDiff(tmpEmpty, 'main', 'HEAD');
    assert.equal(emptyInfo.docsOnlyGates, false);
    assert.equal(emptyInfo.gateScope, 'full');
  } finally {
    fs.rmSync(tmpEmpty, { recursive: true, force: true });
  }
});

test('ship-context: classifies docs-only boundary excluding code, harness files, and agent/skill prompts', () => {
  // Plain docs/content/media files qualify
  for (const f of [
    'README.md',
    'docs/guide.md',
    'docs/notes.txt',
    'docs/diagram.png',
    'docs/agents/overview.md',
    'LICENSE',
    'LICENSE-MIT',
    'LICENSE-APACHE-2.0',
    'NOTICE',
    'AUTHORS',
    'CHANGELOG',
    'docs/Skills-overview.md',
    'license.md',
    'License-MIT.txt',
  ]) {
    assert.equal(isDocsOnlyFile(f), true, `Expected docs-only file: ${f}`);
  }

  // Non-code, but never docs-only for gate scoping: MDX (JSX), SVG
  // (script), and CODEOWNERS (who must approve)
  for (const f of [
    'docs/a.mdx',
    'public/a.svg',
    'CODEOWNERS',
    '.github/CODEOWNERS',
    'docs/CODEOWNERS',
  ]) {
    assert.equal(isNonCodeFile(f), true, `Expected non-code file: ${f}`);
    assert.equal(isDocsOnlyFile(f), false, `Expected non-docs-only file: ${f}`);
  }

  // Dependency manifests named .txt are code
  for (const f of [
    'requirements/base.txt',
    'requirements/dev/test.txt',
    'dev-requirements.txt',
    'test_requirements.txt',
    'base-constraints.txt',
    'runtime.txt',
    'packages.txt',
    'apt.txt',
    'bindep.txt',
  ]) {
    assert.equal(isNonCodeFile(f), false, `Expected dependency file to be code: ${f}`);
    assert.equal(isDocsOnlyFile(f), false, `Expected non-docs-only file: ${f}`);
  }

  // Code, scripts, HTML, build/CI/dependency files are excluded
  for (const f of [
    'src/index.js',
    'scripts/check.sh',
    'docs/agentic-loop.html',
    'requirements.txt',
    'requirements-dev.txt',
    'constraints.txt',
    'CMakeLists.txt',
    '.github/workflows/ci.yml',
    'LICENSE-check.js',
  ]) {
    assert.equal(isDocsOnlyFile(f), false, `Expected non-docs-only file: ${f}`);
  }

  // Harness & instruction files at any depth are excluded
  for (const f of [
    'AGENTS.md',
    'packages/api/AGENTS.md',
    'CLAUDE.md',
    'CLAUDE.local.md',
    'GEMINI.md',
    '.agents/rules/testing.md',
    '.claude/rules/style.md',
    '.github/copilot-instructions.md',
    '.github/instructions/api.md',
    '.cursorrules',
    '.markdownlint.json',
  ]) {
    assert.equal(isDocsOnlyFile(f), false, `Expected harness file excluded from docs-only: ${f}`);
  }

  // Agent/skill/command prompts and plugin definitions are excluded
  for (const f of [
    'agents/code-reviewer.md',
    'skills/commit-push-pr/release-mode.md',
    'skills/pr-description/SKILL.md',
    'commands/deploy.md',
    '.claude-plugin/plugin.json',
    'plugins/foo/agents/reviewer.md',
    'custom/nested/SKILL.md',
    '.github/prompts/review.prompt.md',
    // fail closed: eval prompts and graders, other tools' rule dirs,
    // prompt-file suffixes, nested definition dirs, SKILL.md in any case
    'evals/ship-mode/prompt.md',
    'evals/ship-mode/graders/criteria.md',
    '.windsurf/rules/style.md',
    '.kiro/steering/product.md',
    '.roo/rules/api.md',
    '.continue/rules/review.md',
    '.junie/guidelines.md',
    '.github/chatmodes/plan.chatmode.md',
    'notes/review.prompt.md',
    'notes/plan.chatmode.md',
    'notes/api.instructions.md',
    'packages/x/agents/reviewer.md',
    'packages/x/prompts/system.md',
    'skills/demo/skill.md',
    'custom/SKILL.MD',
  ]) {
    assert.equal(isAgentOrSkillPrompt(f), true, `Expected agent/skill prompt: ${f}`);
    assert.equal(isDocsOnlyFile(f), false, `Expected prompt excluded from docs-only: ${f}`);
  }
});

test('inspectDiff: computes docsOnlyGates, gateScope, and inapplicableGates across diff types', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ship-ctx-docs-scope-'));
  try {
    const git = (args) => execFileSync('git', args, { cwd: tmp, stdio: 'pipe' });
    git(['init', '-b', 'main']);
    git(['config', 'user.email', 'test@example.com']);
    git(['config', 'user.name', 'Test']);

    fs.mkdirSync(path.join(tmp, 'docs'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'agents'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'skills/demo'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'README.md'), '# Repo\n');
    fs.writeFileSync(path.join(tmp, 'docs/guide.md'), '# Guide\n');
    fs.writeFileSync(path.join(tmp, 'AGENTS.md'), '# Rules\n');
    fs.writeFileSync(path.join(tmp, 'agents/reviewer.md'), '# Reviewer\n');
    fs.writeFileSync(path.join(tmp, 'skills/demo/SKILL.md'), '# Demo\n');
    git(['add', '.']);
    git(['commit', '-m', 'chore: init']);

    // Empty diff -> full scope (not docs-only)
    const emptyInfo = inspectDiff(tmp, 'main');
    assert.equal(emptyInfo.docsOnlyGates, false);
    assert.equal(emptyInfo.gateScope, 'full');
    assert.deepEqual(emptyInfo.inapplicableGates, []);

    // Pure docs-only branch
    git(['checkout', '-b', 'docs/guide']);
    fs.writeFileSync(path.join(tmp, 'README.md'), '# Repo\nMore info\n');
    fs.writeFileSync(path.join(tmp, 'docs/guide.md'), '# Guide\nStep 1\n');
    git(['add', 'README.md', 'docs/guide.md']);
    git(['commit', '-m', 'docs: expand guide']);

    const docsInfo = inspectDiff(tmp, 'main');
    assert.equal(docsInfo.docsOnlyGates, true);
    assert.equal(docsInfo.gateScope, 'docs-only');
    assert.deepEqual(docsInfo.inapplicableGates, DOCS_ONLY_INAPPLICABLE_GATES);

    // CLI text output prints gate_scope and inapplicable_gates
    const scriptPath = path.join(__dirname, 'ship-context.js');
    const docsStdout = execFileSync(
      process.execPath,
      [scriptPath, 'diff-info', '--base', 'main', '--repo', tmp],
      { encoding: 'utf8' }
    );
    assert.match(docsStdout, /^gate_scope: docs-only$/m);
    assert.match(docsStdout, /^inapplicable_gates: .*Security \(built-in\)/m);

    // Harness markdown branch: gate_scope stays full
    git(['checkout', 'main']);
    git(['checkout', '-b', 'docs/agents-rule']);
    fs.writeFileSync(path.join(tmp, 'AGENTS.md'), '# Rules\n- New rule\n');
    git(['add', 'AGENTS.md']);
    git(['commit', '-m', 'docs: update AGENTS.md']);

    const harnessInfo = inspectDiff(tmp, 'main');
    assert.equal(harnessInfo.docsOnlyGates, false);
    assert.equal(harnessInfo.gateScope, 'full');
    assert.deepEqual(harnessInfo.inapplicableGates, []);

    // Skill/agent prompt branch: gate_scope stays full
    git(['checkout', 'main']);
    git(['checkout', '-b', 'feat/prompt-edit']);
    fs.writeFileSync(path.join(tmp, 'skills/demo/SKILL.md'), '# Demo\nUpdated\n');
    git(['add', 'skills/demo/SKILL.md']);
    git(['commit', '-m', 'feat: update skill prompt']);

    const promptInfo = inspectDiff(tmp, 'main');
    assert.equal(promptInfo.docsOnlyGates, false);
    assert.equal(promptInfo.gateScope, 'full');
    assert.deepEqual(promptInfo.inapplicableGates, []);

    // A symlink named *.md is never docs-only: its target is outside the diff
    git(['checkout', 'main']);
    git(['checkout', '-b', 'docs/symlink']);
    fs.symlinkSync('../AGENTS.md', path.join(tmp, 'docs/rules.md'));
    git(['add', 'docs/rules.md']);
    git(['commit', '-m', 'docs: link rules']);
    const symlinkInfo = inspectDiff(tmp, 'main');
    assert.deepEqual(symlinkInfo.changedFiles, ['docs/rules.md']);
    assert.equal(symlinkInfo.docsOnlyGates, false);
    assert.equal(symlinkInfo.gateScope, 'full');

    // A gitlink (submodule) named *.md is never docs-only either
    git(['checkout', 'main']);
    git(['checkout', '-b', 'docs/gitlink']);
    const headSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: tmp, encoding: 'utf8' }).trim();
    git(['update-index', '--add', '--cacheinfo', `160000,${headSha},docs/vendored.md`]);
    git(['commit', '-m', 'docs: add vendored docs']);
    const gitlinkInfo = inspectDiff(tmp, 'main');
    assert.deepEqual(gitlinkInfo.changedFiles, ['docs/vendored.md']);
    assert.equal(gitlinkInfo.docsOnlyGates, false);
    assert.equal(gitlinkInfo.gateScope, 'full');
    assert.deepEqual(gitlinkInfo.mdAsCodeConfigs, []);

    // In a Docusaurus repo, .md compiles as MDX, so a .md change keeps full
    // scope while a .txt change is still docs-only
    git(['checkout', 'main']);
    fs.mkdirSync(path.join(tmp, 'website'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'website/docusaurus.config.js'), 'module.exports = {};\n');
    fs.writeFileSync(path.join(tmp, 'docs/notes.txt'), 'notes\n');
    git(['add', 'website/docusaurus.config.js', 'docs/notes.txt']);
    git(['commit', '-m', 'chore: add docs site']);
    git(['checkout', '-b', 'docs/docusaurus-md']);
    fs.writeFileSync(path.join(tmp, 'docs/guide.md'), '# Guide\nMDX now\n');
    git(['add', 'docs/guide.md']);
    git(['commit', '-m', 'docs: edit guide']);
    const mdAsCodeInfo = inspectDiff(tmp, 'main');
    assert.deepEqual(mdAsCodeInfo.mdAsCodeConfigs, ['website/docusaurus.config.js']);
    assert.equal(mdAsCodeInfo.docsOnlyGates, false);
    assert.equal(mdAsCodeInfo.gateScope, 'full');
    const mdAsCodeStdout = execFileSync(
      process.execPath,
      [scriptPath, 'diff-info', '--base', 'main', '--repo', tmp],
      { encoding: 'utf8' }
    );
    assert.match(mdAsCodeStdout, /^md_compiled_as_code: website\/docusaurus\.config\.js$/m);
    git(['checkout', 'main']);
    git(['checkout', '-b', 'docs/docusaurus-txt']);
    fs.writeFileSync(path.join(tmp, 'docs/notes.txt'), 'more notes\n');
    git(['add', 'docs/notes.txt']);
    git(['commit', '-m', 'docs: edit notes']);
    const txtInfo = inspectDiff(tmp, 'main');
    assert.equal(txtInfo.docsOnlyGates, true);

    // VuePress compiles .md into Vue components, so a VuePress config at any
    // depth also keeps a .md change at full scope
    git(['checkout', 'main']);
    git(['rm', '-q', 'website/docusaurus.config.js']);
    fs.mkdirSync(path.join(tmp, 'docs/.vuepress'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'docs/.vuepress/config.js'), 'module.exports = {};\n');
    git(['add', 'docs/.vuepress/config.js']);
    git(['commit', '-m', 'chore: move docs site to VuePress']);
    git(['checkout', '-b', 'docs/vuepress-md']);
    fs.writeFileSync(path.join(tmp, 'docs/guide.md'), '# Guide\n<Badge text="beta" />\n');
    git(['add', 'docs/guide.md']);
    git(['commit', '-m', 'docs: edit guide']);
    const vueInfo = inspectDiff(tmp, 'main');
    assert.deepEqual(vueInfo.mdAsCodeConfigs, ['docs/.vuepress/config.js']);
    assert.equal(vueInfo.docsOnlyGates, false);
    assert.equal(vueInfo.gateScope, 'full');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('inspectDiff and checkPrBody --base: read a diff larger than the default 1 MiB buffer', () => {
  const { checkPrBody } = require(path.join(__dirname, '..', '..', 'pr-description', 'scripts', 'check-pr-body'));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ship-ctx-big-'));
  try {
    const git = (args) => execFileSync('git', args, { cwd: tmp, stdio: 'pipe' });
    git(['init', '-b', 'main']);
    git(['config', 'user.email', 'test@example.com']);
    git(['config', 'user.name', 'Test']);
    git(['commit', '--allow-empty', '-m', 'init']);
    git(['checkout', '-b', 'docs/big']);
    // About 1.3 MB of `git diff --raw -z` output: 12,000 entries of ~108 bytes
    const dir = 'docs/a-fairly-long-directory-name-to-pad-each-raw-diff-entry';
    fs.mkdirSync(path.join(tmp, dir), { recursive: true });
    for (let i = 0; i < 12000; i++) {
      fs.writeFileSync(path.join(tmp, dir, `page-${String(i).padStart(5, '0')}.md`), '');
    }
    git(['add', '.']);
    git(['commit', '-q', '-m', 'docs: add pages']);

    const info = inspectDiff(tmp, 'main');
    assert.equal(info.changedFiles.length, 12000);
    assert.equal(info.gateScope, 'docs-only');

    const res = checkPrBody('## Summary\nDocs.\n', { repoDir: tmp, baseBranch: 'main' });
    assert.ok(
      !res.errors.some((e) => /Could not diff/.test(e)),
      `unexpected diff error: ${res.errors.join('; ')}`
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('MD_AS_CODE_CONFIG_RE: matches Docusaurus, VitePress and VuePress configs at any depth, by full path', () => {
  const { MD_AS_CODE_CONFIG_RE } = require('./ship-context');
  for (const p of [
    'docusaurus.config.ts',
    'website/docusaurus.config.js',
    '.vitepress/config.mts',
    'docs/.vitepress/config.ts',
    'docs/.vitepress/config/index.ts',
    'docs/.vuepress/config.js',
    '.vuepress/config.yml',
    '.vuepress/config.toml',
    'Docs/.VitePress/Config.TS',
  ]) {
    assert.ok(MD_AS_CODE_CONFIG_RE.test(p), `${p} should run .md as code`);
  }
  for (const p of [
    'config.ts',
    'docs/vitepress/config.ts',
    '.vitepress/theme/index.ts',
    'my.docusaurus.config.js',
    'docs/config.toml',
  ]) {
    assert.ok(!MD_AS_CODE_CONFIG_RE.test(p), `${p} should not match`);
  }
});

test('isDocsOnlyFile: fails closed on dependency .txt names, instruction-file case and name variants, and prompt files', () => {
  // Any .txt with requirements or constraints in its name is a dependency
  // file, and CMakeLists.txt matches in any case
  for (const f of [
    'requirements2.txt',
    'requirements3.11.txt',
    'requirementsdev.txt',
    'devrequirements.txt',
    'constraints2.txt',
    'CMakeLists.TXT',
    'sub/cmakelists.txt',
  ]) {
    assert.equal(isNonCodeFile(f), false, `Expected dependency/build file to be code: ${f}`);
    assert.equal(isDocsOnlyFile(f), false, `Expected non-docs-only file: ${f}`);
  }

  // Instruction files in any case, and other harnesses' instruction files
  for (const f of [
    'claude.md',
    'agents.md',
    'AGENTS.MD',
    'CLAUDE.MD',
    'sub/claude.local.md',
    'AGENT.md',
    'WARP.md',
    'CRUSH.md',
    'QWEN.md',
    'CONVENTIONS.md',
    'pkg/Agents.md',
  ]) {
    assert.equal(isHarnessFile(f), true, `Expected harness file: ${f}`);
    assert.equal(isDocsOnlyFile(f), false, `Expected harness file excluded from docs-only: ${f}`);
  }

  // Singular agent/prompt folders, output styles, prompt-named markdown and
  // text, and text files under a source folder
  for (const f of [
    'src/agent/instructions.md',
    'src/prompt/review.md',
    'src/lib/system-prompt.md',
    'notes/Prompts.md',
    'output-styles/terse.md',
    'src/llm/system_prompt.txt',
    'notes/Prompt-v2.TXT',
    'src/templates/greeting.txt',
    'packages/api/lib/welcome.txt',
    'app/messages.txt',
  ]) {
    assert.equal(isAgentOrSkillPrompt(f), true, `Expected agent/skill prompt: ${f}`);
    assert.equal(isDocsOnlyFile(f), false, `Expected prompt excluded from docs-only: ${f}`);
  }

  // Plain docs stay docs-only
  for (const f of [
    'README.md',
    'docs/guide.md',
    'docs/agent/overview.md',
    'notes.txt',
    'docs/release-notes.txt',
    'src/README.md',
  ]) {
    assert.equal(isDocsOnlyFile(f), true, `Expected docs-only file: ${f}`);
  }
});

test('parseRawDiff and isDocsOnlyEntry: read modes and keep symlinks and gitlinks out of docs-only', () => {
  const z = '\0';
  const raw =
    ':100644 100644 aaaaaaa bbbbbbb M' + z + 'README.md' + z +
    ':000000 120000 0000000 ccccccc A' + z + 'docs/link.md' + z +
    ':000000 160000 0000000 ddddddd A' + z + 'docs/sub.md' + z +
    ':100644 000000 eeeeeee 0000000 D' + z + 'docs/old.md' + z;
  const entries = parseRawDiff(raw);
  assert.deepEqual(entries, [
    { path: 'README.md', srcMode: '100644', dstMode: '100644' },
    { path: 'docs/link.md', srcMode: '000000', dstMode: '120000' },
    { path: 'docs/sub.md', srcMode: '000000', dstMode: '160000' },
    { path: 'docs/old.md', srcMode: '100644', dstMode: '000000' },
  ]);
  assert.deepEqual(
    entries.map(isDocsOnlyEntry),
    [true, false, false, true]
  );
  assert.deepEqual(parseRawDiff(''), []);
});

// --- review-check: code-reviewer report invariants ---

function review({ verdict, fixLoop, introduced = 'None', existing = 'None', extra = '' }) {
  return `## Code Review — 2 files
**Scope:** main...HEAD (merge base: abc1234)
**Verdict:** ${verdict}
**Fix loop:** ${fixLoop}

### Introduced
${introduced}

### Existing
${existing}
${extra}
### Gaps
None
`;
}

const F = (sev, tags, rest, id = 'F1') => `- **[${sev}]** ${tags}${id} lib/a.js:3 — bug. Failure: x=1 → wrong. Fix: y. ${rest}`;

test('checkReview: a consistent report passes (the not-contained eval report)', () => {
  const md = fs
    .readFileSync(path.join(__dirname, '..', '..', '..', 'evals', 'ship-mode-not-contained-recorded', 'prompt.md'), 'utf8')
    .match(/^ *```\n( *## Code Review[\s\S]*?)^ *```/m)[1]
    .replace(/^ {3}/gm, '');
  const res = checkReview(md);
  assert.equal(res.ok, true, res.errors.join('; '));
  assert.equal(res.fixLoop, 'NOT REQUIRED');
  assert.equal(res.introduced, 2);
});

test('checkReview: PASS with no findings, and "None" sections', () => {
  const res = checkReview(review({ verdict: 'PASS', fixLoop: 'NOT REQUIRED' }));
  assert.equal(res.ok, true, res.errors.join('; '));
});

test('checkReview: an introduced HIGH marked contained, with Fix loop NOT REQUIRED, fails twice', () => {
  const res = checkReview(
    review({ verdict: 'ISSUES (HIGH)', fixLoop: 'NOT REQUIRED', introduced: F('HIGH', '(code-reviewer) ', '→ contained') })
  );
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => /must be "→ must fix"/.test(e)), res.errors.join('; '));
  assert.ok(res.errors.some((e) => /Fix loop:\*\*` says NOT REQUIRED.*REQUIRED/.test(e)), res.errors.join('; '));
});

test('checkReview: one contained MEDIUM requires the fix loop; one not-contained MEDIUM does not', () => {
  const contained = review({ verdict: 'ISSUES (MEDIUM)', fixLoop: 'NOT REQUIRED', introduced: F('MEDIUM', '(code-reviewer) ', '→ contained') });
  const r1 = checkReview(contained);
  assert.equal(r1.ok, false);
  assert.equal(r1.fixLoop, 'REQUIRED');
  assert.equal(checkReview(contained.replace('NOT REQUIRED', 'REQUIRED (1 contained MEDIUM)')).ok, true);

  const nc = review({
    verdict: 'ISSUES (MEDIUM)',
    fixLoop: 'NOT REQUIRED',
    introduced: F('MEDIUM', '(code-reviewer) ', '→ not contained: contract — changes the public API'),
  });
  assert.equal(checkReview(nc).ok, true, checkReview(nc).errors.join('; '));
});

test('checkReview: 2+ in-scope MEDIUMs must all be must fix; an out-of-scope one is not counted', () => {
  const two = [F('MEDIUM', '(code-reviewer) ', '→ must fix'), F('MEDIUM', '(/code-review) ', '→ contained', 'F2')].join('\n');
  const res = checkReview(review({ verdict: 'ISSUES (MEDIUM)', fixLoop: 'REQUIRED (2 MEDIUM)', introduced: two }));
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => /2 in-scope MEDIUMs/.test(e)), res.errors.join('; '));

  const scoped = [F('MEDIUM', '(code-reviewer) ', '→ contained'), F('MEDIUM', '(code-reviewer) ', '→ not contained: scope — #7 never asked', 'F2')].join('\n');
  assert.equal(checkReview(review({ verdict: 'ISSUES (MEDIUM)', fixLoop: 'REQUIRED', introduced: scoped })).ok, true);
});

test('checkReview: a /security-review finding without [security], a missing call, and a wrong Verdict fail', () => {
  const res = checkReview(
    review({
      verdict: 'PASS',
      fixLoop: 'NOT REQUIRED',
      introduced: '- **[LOW]** (/security-review) F1 lib/a.js:3 — weak check. Fix: y.',
      existing: F('LOW', '(code-reviewer) ', '→ must fix', 'F2'),
    })
  );
  assert.equal(res.ok, false);
  const all = res.errors.join('\n');
  assert.match(all, /must carry `\[security\]`/);
  assert.match(all, /must end in "→ must fix"/);
  assert.match(all, /Existing: an existing finding carries no `→` call/);
  assert.match(all, /Verdict:\*\*` says "PASS".*"ISSUES \(LOW\)"/);
});

test('checkReview: missing Verdict, Fix loop, sections, and unknown sources fail', () => {
  const res = checkReview('## Code Review\n\n### Introduced\n- **[LOW]** (security-auditor) F1 a.js:1 — x. → contained\n');
  const all = res.errors.join('\n');
  assert.match(all, /Missing `\*\*Verdict:\*\*`/);
  assert.match(all, /Missing `\*\*Fix loop:\*\*`/);
  assert.match(all, /Missing `### Existing`/);
  assert.match(all, /unknown source "security-auditor"/);
});

test('checkReview and check-pr-body agree on which findings are security', () => {
  const { parseReviewFindings } = require(path.join(__dirname, '..', '..', 'pr-description', 'scripts', 'check-pr-body'));
  const md = review({
    verdict: 'ISSUES (MEDIUM)',
    fixLoop: 'REQUIRED',
    introduced: [
      F('MEDIUM', '[security] (code-reviewer) ', '→ contained'),
      F('LOW', '[security] (/security-review, code-reviewer) ', '→ contained', 'F2'),
      F('LOW', '(code-reviewer) ', '→ contained', 'F3'),
    ].join('\n'),
  });
  assert.equal(checkReview(md).ok, true, checkReview(md).errors.join('; '));
  assert.deepEqual(
    parseReviewFindings(md).map((f) => f.isSecurity),
    [true, true, false]
  );
});

test('checkReview --previous: every earlier introduced finding reappears, and Resolved keeps [security]', () => {
  const previous = review({
    verdict: 'ISSUES (HIGH)',
    fixLoop: 'REQUIRED (1 HIGH)',
    introduced: [
      F('HIGH', '[security] (code-reviewer) ', '→ must fix'),
      '- **[MEDIUM]** (code-reviewer) F2 lib/b.js:7 — edge case. Failure: x. Fix: y. → not contained: scope — #7 never asked',
    ].join('\n'),
  });
  const resolvedHigh = (tag) => `\n### Resolved (re-review only)\n- **[HIGH]** ${tag}(code-reviewer) F1 lib/a.js:4 — fixed in 1234abc\n`;
  const carried = '- **[MEDIUM]** (code-reviewer) F2 lib/b.js:7 — edge case. Failure: x. Fix: y. → not contained: scope — #7 never asked';

  // Both carried forward: the HIGH resolved with its tag, the MEDIUM still open.
  const good = review({ verdict: 'ISSUES (MEDIUM)', fixLoop: 'NOT REQUIRED', introduced: carried, extra: resolvedHigh('[security] ') });
  const ok = checkReview(good, { previous });
  assert.equal(ok.ok, true, ok.errors.join('; '));

  // The open MEDIUM omitted, and the resolved HIGH missing [security].
  const bad = review({ verdict: 'PASS', fixLoop: 'NOT REQUIRED', extra: resolvedHigh('') });
  assert.equal(checkReview(bad).ok, true, 'without --previous the omission passes');
  const res = checkReview(bad, { previous });
  assert.equal(res.ok, false);
  const all = res.errors.join('\n');
  assert.match(all, /introduced MEDIUM finding in lib\/b\.js is not listed again/);
  assert.match(all, /introduced HIGH \[security\] finding in lib\/a\.js is not listed again under Introduced at HIGH or higher with `\[security\]`/);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-check-prev-'));
  fs.writeFileSync(path.join(dir, 'prev.md'), previous);
  fs.writeFileSync(path.join(dir, 'bad.md'), bad);
  const log = console.log;
  const err = console.error;
  console.log = () => {};
  console.error = () => {};
  try {
    assert.equal(shipContextMain(['review-check', '--base', 'HEAD', '--review-file', path.join(dir, 'bad.md')]), 0);
    assert.equal(shipContextMain(['review-check', '--base', 'HEAD', '--review-file', path.join(dir, 'bad.md'), '--previous', path.join(dir, 'prev.md')]), 1);
    assert.equal(shipContextMain(['review-check', '--base', 'HEAD', '--review-file', path.join(dir, 'bad.md'), '--previous', path.join(dir, 'nope.md')]), 2);
  } finally {
    console.log = log;
    console.error = err;
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('checkReview --previous: the first grade holds (a raise passes; a lower grade or Existing fails)', () => {
  const first = review({ verdict: 'ISSUES (MEDIUM)', fixLoop: 'REQUIRED (1 contained MEDIUM)', introduced: F('MEDIUM', '(code-reviewer) ', '→ contained') });
  const raised = review({ verdict: 'ISSUES (HIGH)', fixLoop: 'REQUIRED (1 HIGH)', introduced: F('HIGH', '(code-reviewer) ', '→ must fix') });
  assert.equal(checkReview(raised, { previous: [first] }).ok, true, checkReview(raised, { previous: [first] }).errors.join('; '));

  const lowered = review({ verdict: 'ISSUES (LOW)', fixLoop: 'NOT REQUIRED', introduced: F('LOW', '(code-reviewer) ', '→ not contained: scope — #7 never asked') });
  const low = checkReview(lowered, { previous: [first] });
  assert.equal(low.ok, false);
  assert.match(low.errors.join('\n'), /introduced MEDIUM finding in lib\/a\.js is not listed again under Introduced at MEDIUM or higher.*Disputed: <argument>/);

  const retagged = review({ verdict: 'PASS', fixLoop: 'NOT REQUIRED', existing: '- **[MEDIUM]** (code-reviewer) F1 lib/a.js:3 — bug; `git blame` shows it on main. Failure: x. Fix: y.' });
  const ex = checkReview(retagged, { previous: [first] });
  assert.equal(ex.ok, false);
  assert.match(ex.errors.join('\n'), /introduced MEDIUM finding in lib\/a\.js is not listed again/);

  // The dispute form: kept under Introduced at its grade, with the argument.
  const disputed = review({
    verdict: 'ISSUES (MEDIUM)',
    fixLoop: 'REQUIRED (1 contained MEDIUM)',
    introduced: F('MEDIUM', '(code-reviewer) ', 'Disputed: the author says this line came from another branch; git blame shows it in this branch. → contained'),
  });
  const d = checkReview(disputed, { previous: [first] });
  assert.equal(d.ok, true, d.errors.join('; '));
  assert.equal(d.disputed, 1);
  // Disputed under Existing is no dispute: the grade moved.
  const disputedExisting = checkReview(retagged.replace('Fix: y.', 'Fix: y. Disputed: came from main.'), { previous: [first] });
  assert.match(disputedExisting.errors.join('\n'), /Existing: `Disputed:` goes on a finding kept under Introduced/);

  // Resolved leaves the list only with its fix commit.
  const resolved = (by) => review({ verdict: 'PASS', fixLoop: 'NOT REQUIRED', extra: `\n### Resolved (re-review only)\n- **[MEDIUM]** (code-reviewer) F1 lib/a.js:4 — ${by}\n` });
  assert.equal(checkReview(resolved('fixed in 1234abc'), { previous: [first] }).ok, true);
  assert.equal(checkReview(resolved('no longer applies'), { previous: [first] }).ok, false);
  // A run of hex digits is a fix commit only in "fixed in <sha>" wording.
  for (const by of ['fixed in `1234abc`.', 'Fixed in commit 1234abc (guard added)', 'resolved by 1234abcdef', 'reverted in 1234abc', 'fixed in commits 1234abc and 89abcde', 'fixed in the fix commit 1234abc', 'fixed in **1234abc**']) {
    assert.equal(checkReview(resolved(by), { previous: [first] }).ok, true, by);
  }
  for (const by of ['the defaced header is no longer emitted', 'withdrawn, see issue 12345678', 'fixed in the 1234abc cleanup']) {
    assert.equal(checkReview(resolved(by), { previous: [first] }).ok, false, by);
  }
});

test('checkReview --previous: every earlier report is the baseline, not only the latest', () => {
  const r0 = review({
    verdict: 'ISSUES (HIGH)',
    fixLoop: 'REQUIRED (1 HIGH)',
    introduced: [F('HIGH', '(code-reviewer) ', '→ must fix'), '- **[LOW]** (code-reviewer) F2 lib/b.js:7 — naming. Failure: x. Fix: y. → contained'].join('\n'),
  });
  // Round 1 lowered the HIGH (a report that should have failed) and fixed the LOW.
  const r1 = review({
    verdict: 'ISSUES (MEDIUM)',
    fixLoop: 'REQUIRED (1 contained MEDIUM)',
    introduced: F('MEDIUM', '(code-reviewer) ', '→ contained'),
    extra: '\n### Resolved (re-review only)\n- **[LOW]** (code-reviewer) F2 lib/b.js:7 — fixed in 1234abc\n',
  });
  const r2 = r1.replace(/### Resolved[\s\S]*?\n\n/, '');
  assert.equal(checkReview(r2, { previous: [r1] }).ok, true, 'against the latest report alone the lower grade passes');
  const res = checkReview(r2, { previous: [r0, r1] });
  assert.equal(res.ok, false);
  assert.match(res.errors.join('\n'), /introduced HIGH finding in lib\/a\.js/);
  assert.doesNotMatch(res.errors.join('\n'), /lib\/b\.js/, 'a finding resolved in an earlier round is off the record');

  const r2ok = review({ verdict: 'ISSUES (HIGH)', fixLoop: 'REQUIRED (1 HIGH)', introduced: F('HIGH', '(code-reviewer) ', '→ must fix') });
  assert.equal(checkReview(r2ok, { previous: [r0, r1] }).ok, true, checkReview(r2ok, { previous: [r0, r1] }).errors.join('; '));

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-check-rounds-'));
  const log = console.log;
  const err = console.error;
  console.log = () => {};
  console.error = () => {};
  try {
    for (const [name, md] of Object.entries({ r0, r1, r2, r2ok })) fs.writeFileSync(path.join(dir, `${name}.md`), md);
    const prev = ['--previous', path.join(dir, 'r0.md'), '--previous', path.join(dir, 'r1.md')];
    assert.equal(shipContextMain(['review-check', '--base', 'HEAD', '--review-file', path.join(dir, 'r2.md'), ...prev]), 1);
    assert.equal(shipContextMain(['review-check', '--base', 'HEAD', '--review-file', path.join(dir, 'r2ok.md'), ...prev]), 0);
  } finally {
    console.log = log;
    console.error = err;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkReview: every Introduced and Resolved finding carries an ID, unique within the report', () => {
  const noId = checkReview(review({ verdict: 'ISSUES (HIGH)', fixLoop: 'REQUIRED (1 HIGH)', introduced: F('HIGH', '(code-reviewer) ', '→ must fix', '') }));
  assert.equal(noId.ok, false);
  assert.match(noId.errors.join('\n'), /Introduced: a finding needs its ID \(F<n>\) right after its sources/);

  const resolvedNoId = checkReview(review({ verdict: 'PASS', fixLoop: 'NOT REQUIRED', extra: '\n### Resolved (re-review only)\n- **[LOW]** (code-reviewer) lib/a.js:4 — fixed in 1234abc\n' }));
  assert.match(resolvedNoId.errors.join('\n'), /Resolved: a finding needs its ID/);

  // Existing entries need none.
  const existingNoId = review({ verdict: 'PASS', fixLoop: 'NOT REQUIRED', existing: '- **[HIGH]** (code-reviewer) lib/a.js:3 — bug; `git blame` shows it on main. Failure: x. Fix: y.' });
  assert.equal(checkReview(existingNoId).ok, true, checkReview(existingNoId).errors.join('; '));

  const dup = checkReview(review({
    verdict: 'ISSUES (HIGH)',
    fixLoop: 'REQUIRED (1 HIGH)',
    introduced: [F('HIGH', '(code-reviewer) ', '→ must fix'), F('LOW', '(code-reviewer) ', '→ contained')].join('\n'),
  }));
  assert.equal(dup.ok, false);
  assert.match(dup.errors.join('\n'), /Introduced: F1 is already on another finding in this report/);
});

test('checkReview --previous: findings are matched by ID, so a new finding cannot stand in for an earlier one', () => {
  const cart = (id, sev, what, call) => `- **[${sev}]** (code-reviewer) ${id} lib/cart.js:11 — ${what}. Failure: x. Fix: y. → ${call}`;
  const first = review({ verdict: 'ISSUES (MEDIUM)', fixLoop: 'NOT REQUIRED', introduced: cart('F1', 'MEDIUM', 'total not rounded to cents', 'not contained: scope — #40 never asked') });
  const newF2 = cart('F2', 'MEDIUM', 'discount applied twice on refunds', 'not contained: scope — #40 never asked');

  // (a) F1 omitted, a new F2 in the same file at the same severity.
  const omitted = checkReview(review({ verdict: 'ISSUES (MEDIUM)', fixLoop: 'NOT REQUIRED', introduced: newF2 }), { previous: [first] });
  assert.equal(omitted.ok, false);
  assert.match(omitted.errors.join('\n'), /introduced MEDIUM finding in lib\/cart\.js is not listed again .*keeping its ID F1/);
  // (b) F1 moved to Existing, the new F2 under Introduced.
  const moved = checkReview(
    review({ verdict: 'ISSUES (MEDIUM)', fixLoop: 'NOT REQUIRED', introduced: newF2, existing: '- **[MEDIUM]** (code-reviewer) F1 lib/cart.js:11 — total not rounded to cents; came from another branch. Failure: x. Fix: y.' }),
    { previous: [first] }
  );
  assert.equal(moved.ok, false);
  assert.match(moved.errors.join('\n'), /keeping its ID F1/);
  // The same finding under a new number is not the same finding.
  const renumbered = checkReview(review({ verdict: 'ISSUES (MEDIUM)', fixLoop: 'NOT REQUIRED', introduced: cart('F3', 'MEDIUM', 'total not rounded to cents', 'not contained: scope — #40 never asked') }), { previous: [first] });
  assert.match(renumbered.errors.join('\n'), /keeping its ID F1/);
  // Kept with its ID beside the new F2: passes.
  const both = review({ verdict: 'ISSUES (MEDIUM)', fixLoop: 'NOT REQUIRED', introduced: [cart('F1', 'MEDIUM', 'total not rounded to cents', 'not contained: scope — #40 never asked'), newF2].join('\n') });
  assert.equal(checkReview(both, { previous: [first] }).ok, true, checkReview(both, { previous: [first] }).errors.join('; '));

  // A resolved ID is retired: a later finding under it is rejected.
  const resolved = review({ verdict: 'PASS', fixLoop: 'NOT REQUIRED', extra: '\n### Resolved (re-review only)\n- **[MEDIUM]** (code-reviewer) F1 lib/cart.js:12 — fixed in 1234abc\n' });
  assert.equal(checkReview(resolved, { previous: [first] }).ok, true);
  const reused = checkReview(review({ verdict: 'ISSUES (MEDIUM)', fixLoop: 'NOT REQUIRED', introduced: cart('F1', 'MEDIUM', 'discount applied twice on refunds', 'not contained: scope — #40 never asked') }), { previous: [first, resolved] });
  assert.equal(reused.ok, false);
  assert.match(reused.errors.join('\n'), /Introduced: F1 was used in an earlier report and is no longer open/);
  assert.equal(checkReview(review({ verdict: 'ISSUES (MEDIUM)', fixLoop: 'NOT REQUIRED', introduced: newF2 }), { previous: [first, resolved] }).ok, true);
  // The Resolved line repeated in the next report is not a reuse.
  const repeated = checkReview(resolved, { previous: [first, resolved] });
  assert.equal(repeated.ok, true, repeated.errors.join('; '));

  // An ID on an Existing entry is not used up: the finding may move up to Introduced with it.
  const withExisting = first.replace('### Existing\nNone', '### Existing\n- **[LOW]** (code-reviewer) F2 lib/tax.js:3 — rate table is stale; `git blame` shows it on main. Failure: x. Fix: y.');
  const raisedExisting = review({ verdict: 'ISSUES (MEDIUM)', fixLoop: 'NOT REQUIRED', introduced: [cart('F1', 'MEDIUM', 'total not rounded to cents', 'not contained: scope — #40 never asked'), '- **[LOW]** (code-reviewer) F2 lib/tax.js:3 — rate table is stale; this branch now reads it. Failure: x. Fix: y. → contained'].join('\n') });
  assert.equal(checkReview(raisedExisting, { previous: [withExisting] }).ok, true, checkReview(raisedExisting, { previous: [withExisting] }).errors.join('; '));

  // An earlier report without IDs cannot be matched: say so, no fallback.
  const oldFormat = first.replace('(code-reviewer) F1 ', '(code-reviewer) ');
  const noIds = checkReview(both, { previous: [oldFormat] });
  assert.equal(noIds.ok, false);
  assert.match(noIds.errors.join('\n'), /Earlier report 1: 1 Introduced or Resolved finding\(s\) carry no ID \(F<n>\)/);
});

// Location shapes a finding can name: [as written, path, line].
const SHAPES = [
  ['Dockerfile:12', 'Dockerfile', '12'],
  ['Makefile:3', 'Makefile', '3'],
  ['bin/deploy:4', 'bin/deploy', '4'],
  ['app/[id]/page.tsx:10', 'app/[id]/page.tsx', '10'],
  ['src/routes/+page.server.ts:5', 'src/routes/+page.server.ts', '5'],
  ['.env.example:2', '.env.example', '2'],
  ['packages/@acme/api/src/auth.ts:7', 'packages/@acme/api/src/auth.ts', '7'],
  ['lib/db.js:10', 'lib/db.js', '10'],
  ['lib/db.js', 'lib/db.js', null],
  ['Dockerfile', 'Dockerfile', null],
];

test('parseFindingHead: the ID, then the location as the next token, never one from the prose', () => {
  for (const [loc, file, line] of SHAPES) {
    const want = { id: 'F3', path: file, line };
    assert.deepEqual(parseFindingHead(`F3 ${loc} — runs as root. Failure: scripts/start.sh:2 inherits it.`), want, loc);
    assert.deepEqual(parseFindingHead(`F3 \`${loc}\` — x`), want, `\`${loc}\``);
    assert.deepEqual(parseFindingHead(`F3 ./${loc} — x`), want, `./${loc}`);
    assert.deepEqual(parseFindingHead(`${loc} — x`), { ...want, id: null }, `${loc} with no ID`);
  }
  const head = (text) => parseFindingHead(text);
  assert.deepEqual(head('F12 lib/db.js:10-12 — x'), { id: 'F12', path: 'lib/db.js', line: '10-12' });
  assert.deepEqual(head('F1 AGENTS.md:6 (harness) — says lib/slug.js'), { id: 'F1', path: 'AGENTS.md', line: '6' });
  assert.deepEqual(head('F1 lib/db.js:10, lib/db.js:30 — x'), { id: 'F1', path: 'lib/db.js', line: '10' });
  assert.deepEqual(head('F1 /home/my repo/lib/db.js:10 — x'), { id: 'F1', path: '/home/my repo/lib/db.js', line: '10' });
  assert.deepEqual(head('F2 lib/a.js:4 — fixed in 1234abc'), { id: 'F2', path: 'lib/a.js', line: '4' });
  // A column, wrapping marks or trailing punctuation never cost the line.
  for (const loc of ['lib/db.js:2:5', 'lib/db.js:2:', '**lib/db.js:2**', 'lib/db.js:2.', '(lib/db.js:2)', '[lib/db.js:2]', '"lib/db.js:2"', '`lib/db.js:2:5`', '**lib/db.js:2**.']) {
    assert.deepEqual(head(`F1 ${loc} — x`), { id: 'F1', path: 'lib/db.js', line: '2' }, loc);
  }
  assert.deepEqual(head('F1 app/(shop)/[id]/page.tsx:3:14 — x'), { id: 'F1', path: 'app/(shop)/[id]/page.tsx', line: '3' });
  assert.deepEqual(head('F1 (shop)/[id]:4 — x'), { id: 'F1', path: '(shop)/[id]', line: '4' });
  // An ID anywhere but right after the sources is no ID.
  assert.deepEqual(head('lib/a.js:4 F2 — x'), { id: null, path: 'lib/a.js', line: '4' });
  assert.deepEqual(head('F2lib/a.js:4 — x'), { id: null, path: 'F2lib/a.js', line: '4' });
  // No location: nothing is taken from the prose.
  const none = (id = 'F1') => ({ id, path: null, line: null });
  assert.deepEqual(head('F1 — no rate limit on any route. Failure: x.'), none());
  assert.deepEqual(head('F1 the retry loop in lib/db.js:10 never ends — x'), none());
  assert.deepEqual(head('F1 Makefile targets run as root — x'), none());
  assert.deepEqual(head('F1 N/A — no tests for the new path'), none());
  assert.deepEqual(head('F1'), none());
  assert.deepEqual(head('— no rate limit. Failure: x.'), none(null));
  assert.deepEqual(head(''), none(null));
});

test('checkReview --previous: a finding is matched by its own location, whatever its path shape', () => {
  for (const [loc, file] of SHAPES) {
    const first = review({
      verdict: 'ISSUES (HIGH)',
      fixLoop: 'REQUIRED (1 HIGH)',
      introduced: `- **[HIGH]** [security] (/code-review, code-reviewer) F1 ${loc} — runs as root. Failure: entry script scripts/start.sh inherits root. Fix: add USER. → must fix`,
      extra: loc.includes(':') ? `\n### Dropped\n- /code-review: same root user — merged into ${loc}\n` : '',
    });
    const firstRes = checkReview(first, { codeReviewCandidates: loc.includes(':') ? 2 : 1 });
    assert.equal(firstRes.ok, true, `${loc}: ${firstRes.errors.join('; ')}`);
    assert.equal(firstRes.findings.Introduced[0].file, file, loc);

    const resolved = review({ verdict: 'PASS', fixLoop: 'NOT REQUIRED', extra: `\n### Resolved (re-review only)\n- **[HIGH]** [security] (/code-review, code-reviewer) F1 ${loc} — fixed in 1a2b3c4\n` });
    const ok = checkReview(resolved, { previous: [first] });
    assert.equal(ok.ok, true, `${loc}: ${ok.errors.join('; ')}`);

    const omitted = checkReview(review({ verdict: 'PASS', fixLoop: 'NOT REQUIRED' }), { previous: [first] });
    assert.equal(omitted.ok, false, loc);
    assert.ok(omitted.errors.some((e) => e.includes(`finding in ${file} is not listed again`)), `${loc}: ${omitted.errors.join('; ')}`);
  }
});

test('parseChangedLines: new-side ranges per file; a pure deletion changes none', () => {
  const diff = [
    'diff --git a/lib/a.js b/lib/a.js',
    '--- a/lib/a.js',
    '+++ b/lib/a.js',
    '@@ -3 +3 @@ x',
    '-old',
    '+new',
    '@@ -10,0 +11,2 @@ x',
    '+++ added line that looks like a header',
    '+two',
    '@@ -20,2 +22,0 @@ x',
    '--- removed line that looks like a header',
    '-gone',
    'diff --git a/my file.js b/my file.js',
    '--- a/my file.js\t',
    '+++ b/my file.js\t',
    '@@ -1,2 +1,3 @@',
    '-a',
    '-b',
    '+a',
    '+b',
    '+c',
    '\\ No newline at end of file',
    'diff --git a/gone.js b/gone.js',
    '--- a/gone.js',
    '+++ /dev/null',
    '@@ -1 +0,0 @@',
    '-x',
  ].join('\n');
  const changed = parseChangedLines(diff);
  assert.deepEqual(changed.get('lib/a.js'), [[3, 3], [11, 12]]);
  assert.deepEqual(changed.get('my file.js'), [[1, 3]]);
  assert.equal(changed.has('gone.js'), false);
  assert.equal(changed.has('added line that looks like a header'), false);
});

test('checkReview --base: an Existing finding on a line the branch changed fails', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'review-check-base-'));
  const git = (args) => execFileSync('git', args, { cwd: tmp, stdio: 'pipe' });
  try {
    git(['init', '-q', '-b', 'main']);
    git(['config', 'user.email', 't@example.com']);
    git(['config', 'user.name', 't']);
    fs.mkdirSync(path.join(tmp, 'lib'));
    fs.writeFileSync(path.join(tmp, 'lib/a.js'), 'one\ntwo\nthree\nfour\n');
    git(['add', '.']);
    git(['commit', '-qm', 'base']);
    git(['checkout', '-qb', 'feat']);
    fs.writeFileSync(path.join(tmp, 'lib/a.js'), 'one\ntwo\nTHREE\nfour\n');
    git(['commit', '-qam', 'change line 3']);
    const changedLines = getChangedLines(tmp, 'main');
    assert.deepEqual(changedLines.get('lib/a.js'), [[3, 3]]);

    const existing = (loc) => review({ verdict: 'PASS', fixLoop: 'NOT REQUIRED', existing: `- **[HIGH]** (code-reviewer) ${loc} — bug; came from another branch. Failure: x. Fix: y.` });
    const onChanged = checkReview(existing('lib/a.js:3'), { changedLines });
    assert.equal(onChanged.ok, false);
    assert.match(onChanged.errors.join('\n'), /Existing: lib\/a\.js:3 is on a line this branch changed/);
    assert.equal(checkReview(existing('./lib/a.js:2-4'), { changedLines }).ok, false, 'a range over a changed line');
    assert.equal(checkReview(existing('lib/a.js:1'), { changedLines }).ok, true);
    assert.equal(checkReview(existing('lib/a.js:3')).ok, true, 'without --base the check is skipped');

    // Every path shape is looked up as written, not by a pattern inside it.
    git(['checkout', '-q', 'main']);
    const lined = SHAPES.filter(([, , line]) => line);
    for (const [, file] of lined) {
      fs.mkdirSync(path.dirname(path.join(tmp, file)), { recursive: true });
      fs.writeFileSync(path.join(tmp, file), Array.from({ length: 14 }, (_, i) => `line ${i + 1}`).join('\n') + '\n');
    }
    git(['add', '.']);
    git(['commit', '-qm', 'shapes']);
    git(['checkout', '-q', 'feat']);
    git(['merge', '-q', '--no-edit', 'main']);
    for (const [, file, line] of lined) {
      const text = fs.readFileSync(path.join(tmp, file), 'utf8').split('\n');
      text[Number(line) - 1] = 'CHANGED';
      fs.writeFileSync(path.join(tmp, file), text.join('\n'));
    }
    git(['commit', '-qam', 'change one line per shape']);
    const shapeLines = getChangedLines(tmp, 'main');
    for (const [loc, file, line] of lined) {
      assert.deepEqual(shapeLines.get(file), [[Number(line), Number(line)]], file);
      const res = checkReview(existing(loc), { changedLines: shapeLines });
      assert.equal(res.ok, false, loc);
      assert.ok(res.errors.some((e) => e.includes(`Existing: ${loc} is on a line this branch changed`)), `${loc}: ${res.errors.join('; ')}`);
      assert.equal(checkReview(existing(`${file}:1`), { changedLines: shapeLines }).ok, true, `${file}:1 is unchanged`);
    }
    // A changed file named with no line cannot be placed: rejected until it carries one.
    const noLine = checkReview(existing('Dockerfile'), { changedLines: shapeLines });
    assert.equal(noLine.ok, false);
    assert.match(noLine.errors.join('\n'), /Existing: Dockerfile is a file this branch changed and the finding names no line/);
    assert.equal(checkReview(existing('docs/untouched.md'), { changedLines: shapeLines }).ok, true, 'a file the branch did not change needs no line');
    // An absolute path is reduced to the changed file it names.
    const abs = checkReview(existing(`${tmp}/lib/a.js:3`), { changedLines: shapeLines, repoRoot: tmp });
    assert.ok(abs.errors.some((e) => e.includes('is on a line this branch changed')), abs.errors.join('; '));
    assert.equal(checkReview(existing(`${tmp}/lib/a.js:1`), { changedLines: shapeLines, repoRoot: tmp }).ok, true);
    const other = checkReview(existing('/mnt/other/checkout/lib/a.js:3'), { changedLines: shapeLines, repoRoot: tmp });
    assert.ok(other.errors.some((e) => e.includes('is on a line this branch changed')), other.errors.join('; '));
    assert.equal(checkReview(existing(`${tmp}/lib/a.js`), { changedLines: shapeLines, repoRoot: tmp }).ok, false, 'absolute path, no line');
    // Outside the checkout, a bare file name or a different folder is not the changed file.
    for (const loc of ['/usr/lib/node_modules/foo/Dockerfile:12', '/mnt/other/checkout/docs/a.js:3', '/mnt/other/Dockerfile']) {
      const res = checkReview(existing(loc), { changedLines: shapeLines, repoRoot: tmp });
      assert.equal(res.ok, true, `${loc}: ${res.errors.join('; ')}`);
    }
    assert.equal(checkReview(existing('/repo/sub/a.js:3'), { changedLines: shapeLines }).ok, true, 'no repo root given');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-check-badbase-'));
  const log = console.log;
  const err = console.error;
  console.log = () => {};
  console.error = () => {};
  try {
    fs.writeFileSync(path.join(dir, 'r.md'), review({ verdict: 'PASS', fixLoop: 'NOT REQUIRED' }));
    assert.equal(shipContextMain(['review-check', '--review-file', path.join(dir, 'r.md'), '--base', 'no-such-ref-xyz']), 2);
  } finally {
    console.log = log;
    console.error = err;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkReview: a section that opens with "None" and then lists findings is rejected, and the findings are read', () => {
  const high = F('HIGH', '[security] (code-reviewer) ', '→ must fix');
  const res = checkReview(review({ verdict: 'PASS', fixLoop: 'NOT REQUIRED', introduced: `None in the cleanup commits.\n${high}` }));
  assert.equal(res.ok, false);
  assert.equal(res.introduced, 1);
  assert.match(res.errors.join('\n'), /Introduced: the section opens with "None" but lists entries after it/);
  // "None" with a note and no entries is still an empty section.
  const note = checkReview(review({ verdict: 'PASS', fixLoop: 'NOT REQUIRED', introduced: 'None in the cleanup commits.\nNothing else changed.' }));
  assert.equal(note.ok, true, note.errors.join('; '));
});

test('checkReview: the Verdict may carry emphasis, punctuation and a note', () => {
  const pass = (verdict) => checkReview(review({ verdict, fixLoop: 'NOT REQUIRED' }));
  for (const v of ['PASS', 'PASS.', 'PASS. No findings.', '`PASS`', '**PASS**', 'PASS — existing findings only', 'PASS (existing findings only)']) {
    assert.equal(pass(v).ok, true, `${v}: ${pass(v).errors.join('; ')}`);
  }
  for (const v of ['PASSED', 'ISSUES (LOW)', 'PASSING with notes']) {
    assert.equal(pass(v).ok, false, v);
  }
  const issues = (verdict) => checkReview(review({ verdict, fixLoop: 'REQUIRED (1 HIGH)', introduced: F('HIGH', '(code-reviewer) ', '→ must fix') }));
  for (const v of ['ISSUES (HIGH)', '**ISSUES (HIGH)**', 'ISSUES (HIGH). One must-fix finding.']) {
    assert.equal(issues(v).ok, true, `${v}: ${issues(v).errors.join('; ')}`);
  }
  assert.equal(issues('ISSUES (MEDIUM)').ok, false);
  assert.equal(issues('PASS').ok, false);
});

test('sub-bullets: review-check and check-pr-body read the same text for a finding', () => {
  const { parseReviewFindings, checkPrBody } = require(path.join(__dirname, '..', '..', 'pr-description', 'scripts', 'check-pr-body'));
  const first = review({ verdict: 'ISSUES (MEDIUM)', fixLoop: 'REQUIRED (F1)', introduced: `${F('MEDIUM', '(code-reviewer) ', '→ contained')}\n${F('LOW', '(code-reviewer) ', '→ contained', 'F2')}` });
  const second = review({
    verdict: 'ISSUES (LOW)',
    fixLoop: 'NOT REQUIRED',
    introduced: '- **[LOW]** (code-reviewer) F2 lib/a.js:3 — bug. Failure: x. Fix: y.\n  - Disputed: the caller already checks this.\n  - → contained',
    extra: '\n### Resolved (re-review only)\n- **[MEDIUM]** (code-reviewer) F1 lib/a.js:3 — the guard is back\n  - fixed in 1234abc\n',
  });
  const res = checkReview(second, { previous: [first] });
  assert.equal(res.ok, true, res.errors.join('; '));
  assert.equal(res.disputed, 1);
  const parsed = parseReviewFindings(second);
  assert.deepEqual(parsed.map((f) => [f.section, f.id, f.disputed]), [['Introduced', 'F2', true], ['Resolved', 'F1', false]]);
  assert.match(parsed[1].text, /fixed in 1234abc/);
  // The body check sees F1 as resolved: only the LOW is owed.
  const body = checkPrBody('x', { repoDir: os.tmpdir(), reviewMarkdowns: [first, second] });
  assert.ok(!body.errors.some((e) => /open introduced MEDIUM/.test(e)), body.errors.join('; '));
  // Bullets indented as a group under their heading are still one finding each.
  const indented = second.split('\n').map((l) => (/^(?:- |  - )/.test(l) ? `   ${l}` : l)).join('\n');
  assert.deepEqual(parseReviewFindings(indented).map((f) => f.id), ['F2', 'F1']);
});

test('checkReview: indented sub-bullets under a finding are part of it', () => {
  const nested = [
    '- **[LOW]** (code-reviewer) F2 lib/b.js:7 — fixed in 1234abc. The new test covers it:',
    '  - Changing `lib/b.js:7` to `slice(0, 59)` fails the assertion.',
    '    - the hook never ran: `[]`',
    '  * Any other exception still propagates.',
  ].join('\n');
  const res = checkReview(review({ verdict: 'PASS', fixLoop: 'NOT REQUIRED', extra: `\n### Resolved (re-review only)\n${nested}\n` }));
  assert.equal(res.ok, true, res.errors.join('; '));
  // The call may sit on a nested line, and a bullet at the margin is still its own finding.
  const withCall = checkReview(review({
    verdict: 'ISSUES (HIGH)',
    fixLoop: 'REQUIRED (1 HIGH)',
    introduced: '- **[HIGH]** (code-reviewer) F1 lib/a.js:3 — bug. Failure: x. Fix: y.\n  - detail one\n  - → must fix',
  }));
  assert.equal(withCall.ok, true, withCall.errors.join('; '));
  const margin = checkReview(review({
    verdict: 'ISSUES (HIGH)',
    fixLoop: 'REQUIRED (1 HIGH)',
    introduced: `${F('HIGH', '(code-reviewer) ', '→ must fix')}\n- a second entry with no severity`,
  }));
  assert.equal(margin.ok, false);
  // A nested bullet that is a finding in the wrong format is rejected, not swallowed.
  for (const nested of ['  - **HIGH** [security] F2 lib/b.js:2 — SQL built from request input. → contained', '  - [MEDIUM] (code-reviewer) F2 lib/b.js:1 — y. → contained', '  - HIGH: lib/c.js:9 drops the auth check → contained', '  - F2 lib/b.js:2 — another bug → contained']) {
    const res = checkReview(review({ verdict: 'ISSUES (LOW)', fixLoop: 'NOT REQUIRED', introduced: `${F('LOW', '(code-reviewer) ', '→ contained')}\n${nested}` }));
    assert.equal(res.ok, false, nested);
    assert.match(res.errors.join('\n'), /a nested bullet opens with a severity or a finding ID/, nested);
  }
  // A detail that merely mentions a severity word or another finding passes.
  const detail = checkReview(review({ verdict: 'ISSUES (LOW)', fixLoop: 'NOT REQUIRED', introduced: '- **[LOW]** (code-reviewer) F1 lib/a.js:3 — bug. Failure: x. Fix: y.\n  - Low traffic paths are not affected, unlike F9.\n  - High-volume callers hit it first.\n  - → contained' }));
  assert.equal(detail.ok, true, detail.errors.join('; '));
  // In a section indented as a whole, each bullet is still its own finding.
  const two = `   ${F('HIGH', '(code-reviewer) ', '→ must fix')}\n   ${F('LOW', '(code-reviewer) ', '', 'F2')}\n     - a detail of the second\n     → contained`;
  const indented = checkReview(review({ verdict: 'ISSUES (HIGH)', fixLoop: 'REQUIRED (1 HIGH)', introduced: two }));
  assert.equal(indented.ok, true, indented.errors.join('; '));
  assert.equal(indented.introduced, 2);
});

test('checkReview: [security] after the sources, the ID or the location is rejected', () => {
  const base = { verdict: 'ISSUES (HIGH)', fixLoop: 'REQUIRED (1 HIGH)' };
  const afterId = '- **[HIGH]** (code-reviewer) F1 [security] lib/a.js:3 — bug. Failure: x. Fix: y. → must fix';
  const afterSources = '- **[HIGH]** (code-reviewer) [security] F1 lib/a.js:3 — bug. Failure: x. Fix: y. → must fix';
  const afterLocation = '- **[HIGH]** (code-reviewer) F1 lib/a.js:3 [security] — bug. Failure: x. Fix: y. → must fix';
  const ticked = '- **[HIGH]** (code-reviewer) F1 `[security]` lib/a.js:3 — bug. Failure: x. Fix: y. → must fix';
  for (const introduced of [afterId, afterSources, afterLocation, ticked]) {
    const res = checkReview(review({ ...base, introduced }));
    assert.equal(res.ok, false);
    assert.match(res.errors.join('\n'), /\[security\]\` goes right after the severity/);
  }
  // The tag in its place, and the word in a finding's prose, both pass.
  const ok = checkReview(review({ ...base, introduced: F('HIGH', '[security] (code-reviewer) ', 'The `[security]` tag is dropped. → must fix') }));
  assert.equal(ok.ok, true, ok.errors.join('; '));
});

test('checkReview --code-review-candidates: every candidate is a finding or a drop with an allowed reason', () => {
  const kept = F('HIGH', '(/code-review, code-reviewer) ', '→ must fix');
  const dropped = (reason) => `\n### Dropped\n- /code-review: balance read and write race — ${reason}\n- style (/code-review): line over 80 characters — no project rule\n`;
  const base = { verdict: 'ISSUES (HIGH)', fixLoop: 'REQUIRED (1 HIGH)', introduced: kept };

  const ok = checkReview(review({ ...base, extra: dropped("can't happen: lib/a.js:3 holds the row lock") }), { codeReviewCandidates: 3 });
  assert.equal(ok.ok, true, ok.errors.join('; '));

  // A typographic apostrophe reads the same.
  const curly = checkReview(review({ ...base, extra: dropped('can’t happen: lib/a.js:3 holds the row lock') }), { codeReviewCandidates: 3 });
  const capital = checkReview(review({ ...base, extra: dropped("Can't happen: lib/a.js:3 holds the row lock") }), { codeReviewCandidates: 3 });
  assert.equal(capital.ok, true, capital.errors.join('; '));
  assert.equal(curly.ok, true, curly.errors.join('; '));

  // "intended behavior" is no drop reason, so that candidate is unaccounted for.
  const bad = checkReview(review({ ...base, extra: dropped('intended behavior') }), { codeReviewCandidates: 3 });
  assert.equal(bad.ok, false);
  const all = bad.errors.join('\n');
  assert.match(all, /Dropped: an entry must read/);
  assert.match(all, /\/code-review reported 3 candidate\(s\), but this report accounts for 2/);

  // A candidate that vanished without a drop entry.
  const gone = checkReview(review(base), { codeReviewCandidates: 2 });
  assert.equal(gone.ok, false);
  assert.match(gone.errors.join('\n'), /accounts for 1 \(1 finding\(s\) naming \/code-review as a source, 0 \/code-review Dropped entries\)/);

  // A duplicate merged into a listed /code-review finding is accounted for.
  const merge = (target) => `\n### Dropped\n- /code-review: docstring claims one transaction — merged into ${target}\n`;
  const dup = checkReview(review({ ...base, extra: merge('lib/a.js:3 HIGH') }), { codeReviewCandidates: 2 });
  assert.equal(dup.ok, true, dup.errors.join('; '));
  // Merged into a file no listed /code-review finding names: the candidate is gone.
  const stray = checkReview(review({ ...base, extra: merge('lib/other.js:9') }), { codeReviewCandidates: 2 });
  assert.equal(stray.ok, false);
  assert.match(stray.errors.join('\n'), /"merged into" must name the path:LINE of a listed finding/);

  const log = console.log;
  const err = console.error;
  console.log = () => {};
  console.error = () => {};
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-check-cr-'));
  try {
    fs.writeFileSync(path.join(dir, 'r.md'), review(base));
    assert.equal(shipContextMain(['review-check', '--base', 'HEAD', '--review-file', path.join(dir, 'r.md'), '--code-review-candidates', '1']), 0);
    assert.equal(shipContextMain(['review-check', '--base', 'HEAD', '--review-file', path.join(dir, 'r.md'), '--code-review-candidates', '2']), 1);
    assert.equal(shipContextMain(['review-check', '--base', 'HEAD', '--review-file', path.join(dir, 'r.md'), '--code-review-candidates', 'two']), 2);
  } finally {
    console.log = log;
    console.error = err;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ship-context CLI review-check: exit 0 on a clean report, 1 on a mismatch, 2 on usage errors', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-check-'));
  const good = path.join(dir, 'good.md');
  const bad = path.join(dir, 'bad.md');
  fs.writeFileSync(good, review({ verdict: 'PASS', fixLoop: 'NOT REQUIRED' }));
  fs.writeFileSync(bad, review({ verdict: 'PASS', fixLoop: 'REQUIRED' }));
  const log = console.log;
  const err = console.error;
  const stderr = [];
  console.log = () => {};
  console.error = (msg) => stderr.push(msg);
  try {
    assert.equal(shipContextMain(['review-check', '--base', 'HEAD', '--review-file', good]), 0);
    assert.equal(shipContextMain(['review-check', '--base', 'HEAD', '--review-file', bad, '--json']), 1);
    assert.equal(shipContextMain(['review-check']), 2);
    stderr.length = 0;
    assert.equal(shipContextMain(['review-check', '--review-file', good]), 2, 'ship mode always has a base: --base is required');
    assert.match(stderr.join('\n'), /--base <ref> is required/);
    assert.equal(shipContextMain(['review-check', '--base', 'HEAD', '--review-file', path.join(dir, 'nope.md')]), 2);
  } finally {
    console.log = log;
    console.error = err;
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('parseChangedLines: context lines in a fused hunk are skipped, not read as changes', () => {
  const diff = [
    'diff --git a/a.txt b/a.txt',
    '--- a/a.txt',
    '+++ b/a.txt',
    '@@ -5,4 +5,4 @@',
    '-five',
    '+FIVE',
    ' six',
    ' seven',
    '-eight',
    '+EIGHT',
    'diff --git a/b.txt b/b.txt',
    '--- a/b.txt',
    '+++ b/b.txt',
    '@@ -3 +3 @@',
    '-three',
    '+THREE',
  ].join('\n');
  const changed = parseChangedLines(diff);
  assert.deepEqual(changed.get('a.txt'), [[5, 5], [8, 8]]);
  assert.deepEqual(changed.get('b.txt'), [[3, 3]]);
});

test('getChangedLines: a diff.interHunkContext setting does not change the result', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'review-check-ihc-'));
  const git = (args) => execFileSync('git', args, { cwd: tmp, stdio: 'pipe' });
  try {
    git(['init', '-q', '-b', 'main']);
    git(['config', 'user.email', 't@example.com']);
    git(['config', 'user.name', 't']);
    const lines = Array.from({ length: 10 }, (_, i) => `line ${i + 1}`);
    fs.writeFileSync(path.join(tmp, 'a.txt'), lines.join('\n') + '\n');
    fs.writeFileSync(path.join(tmp, 'b.txt'), lines.join('\n') + '\n');
    git(['add', '.']);
    git(['commit', '-qm', 'base']);
    git(['checkout', '-qb', 'feat']);
    const a = [...lines];
    a[4] = 'FIVE';
    a[7] = 'EIGHT';
    const b = [...lines];
    b[2] = 'THREE';
    fs.writeFileSync(path.join(tmp, 'a.txt'), a.join('\n') + '\n');
    fs.writeFileSync(path.join(tmp, 'b.txt'), b.join('\n') + '\n');
    git(['commit', '-qam', 'change']);
    git(['config', 'diff.interHunkContext', '3']);
    const changed = getChangedLines(tmp, 'main');
    assert.deepEqual(changed.get('a.txt'), [[5, 5], [8, 8]]);
    assert.deepEqual(changed.get('b.txt'), [[3, 3]]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('checkReview: an empty section may read _None_, **None** or "No findings"', () => {
  for (const none of ['_None_', '*None*', '**None**', 'None.', '- None', 'No findings.', 'No new findings.', '**No findings**']) {
    const res = checkReview(review({ verdict: 'PASS', fixLoop: 'NOT REQUIRED', introduced: none, existing: none }));
    assert.equal(res.ok, true, `${none}: ${res.errors.join('; ')}`);
  }
  // A finding bullet after such a line is still read and reported.
  const hidden = checkReview(
    review({ verdict: 'PASS', fixLoop: 'NOT REQUIRED', introduced: `_None_\n${F('HIGH', '(code-reviewer) ', '→ must fix')}` })
  );
  assert.equal(hidden.ok, false);
  assert.match(hidden.errors.join('\n'), /opens with "None" but lists entries after it/);
  // A bullet that merely starts with "No" and mentions findings is not an empty section.
  for (const line of ['- No rate limit on /login, so brute-force findings apply → must fix', '- No test covers the findings parser (HIGH, lib/b.js:2) → must fix']) {
    assert.equal(checkReview(review({ verdict: 'PASS', fixLoop: 'NOT REQUIRED', introduced: line })).ok, false, line);
  }
  // A finding written without its dash after "No findings." is still reported.
  const dashless = checkReview(review({ verdict: 'PASS', fixLoop: 'NOT REQUIRED', introduced: `No findings.\n${F('HIGH', '(code-reviewer) ', '→ must fix').slice(2)}` }));
  assert.equal(dashless.ok, false);
  // A word that only starts with "none" is not an empty section.
  assert.equal(checkReview(review({ verdict: 'PASS', fixLoop: 'NOT REQUIRED', introduced: 'Nonexistent guard' })).ok, false);
});
