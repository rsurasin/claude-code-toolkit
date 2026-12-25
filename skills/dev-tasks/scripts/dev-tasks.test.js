'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const {
  parseStatusLine,
  scanDevTasks,
  mapPrsToFolders,
  buildFolderPath,
  main: devTasksMain,
} = require('./dev-tasks');

test('parseStatusLine: validates all 4 fixed status formats and rejects others', () => {
  assert.equal(parseStatusLine('## Tasks\n\nStatus: in progress\n').state, 'in_progress');
  const prOpen = parseStatusLine('Status: PR open (#41)');
  assert.equal(prOpen.valid, true);
  assert.equal(prOpen.prNumber, 41);

  const merged = parseStatusLine('Status: merged to dev (a1b2c3d), not released');
  assert.equal(merged.valid, true);
  assert.equal(merged.baseBranch, 'dev');
  assert.equal(merged.sha, 'a1b2c3d');

  const released = parseStatusLine('Status: released (#50, 2026-11-03)');
  assert.equal(released.valid, true);
  assert.equal(released.releasePr, 50);
  assert.equal(released.releaseDate, '2026-11-03');

  assert.equal(parseStatusLine('Status: done').valid, false);
  assert.equal(parseStatusLine('Status: merged to dev (short), not released').valid, false);
});

test('buildFolderPath: formats issue-numbered and plain paths deterministically', () => {
  const withIssue = buildFolderPath({
    category: 'features',
    slug: 'password-reset',
    issue: 31,
    date: '2026-10-04',
  });
  assert.equal(withIssue.ok, true);
  assert.equal(
    withIssue.folderPath,
    '.claude/dev/features/2026-10-04-gh-31-password-reset/'
  );

  const withoutIssue = buildFolderPath({
    category: 'refactors',
    slug: 'datetime-package',
    date: '2026-06-28',
  });
  assert.equal(withoutIssue.ok, true);
  assert.equal(
    withoutIssue.folderPath,
    '.claude/dev/refactors/2026-06-28-datetime-package/'
  );

  assert.equal(
    buildFolderPath({ category: 'features', slug: 'Bad Slug', date: '2026-10-04' }).ok,
    false
  );
  assert.equal(
    buildFolderPath({ category: 'features', slug: 'ok', issue: 'abc', date: '2026-10-04' }).ok,
    false
  );
});

test('scanDevTasks and mapPrsToFolders: discovers folders, extracts release steps, maps PRs in priority order', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dev-tasks-test-'));
  try {
    fs.writeFileSync(path.join(tmp, '.gitignore'), '.claude/dev/\n');

    // Folder 1: issue #31 (matched by branch gh-31-)
    const f1 = path.join(tmp, '.claude/dev/features/2026-10-04-gh-31-password-reset');
    fs.mkdirSync(f1, { recursive: true });
    fs.writeFileSync(path.join(f1, 'plan.md'), '# Plan\n');
    fs.writeFileSync(
      path.join(f1, 'context.md'),
      '## Session Log\n- 2026-10-05T10:00:00Z: status: PR open (#41)\n- 2026-10-06T10:00:00Z: release PR open (#49)\n- 2026-10-06T11:00:00Z: release PR closed (#49)\n- 2026-10-07T10:00:00Z: release PR open (#50)\n'
    );
    fs.writeFileSync(
      path.join(f1, 'tasks.md'),
      '## Release Steps\n- [ ] deploy together with org/frontend#56\n\nStatus: merged to dev (1234abc), not released\n'
    );

    // Folder 2: matched via Session Log `status: PR open (#43)` only (no gh-<N>)
    const f2 = path.join(tmp, '.claude/dev/fixes/2026-10-05-cap-sets');
    fs.mkdirSync(f2, { recursive: true });
    fs.writeFileSync(path.join(f2, 'plan.md'), '# Plan\n');
    fs.writeFileSync(
      path.join(f2, 'context.md'),
      '## Session Log\n- 2026-10-05T12:00:00Z: status: PR open (#43)\n'
    );
    fs.writeFileSync(
      path.join(f2, 'tasks.md'),
      '## Release Steps\n- [ ] apply migration 0042_cap_sets\n\nStatus: merged to dev (abcdef1), not released\n'
    );

    // Folder 3: unreleased folder with no matching PR
    const f3 = path.join(tmp, '.claude/dev/chores/2026-10-06-orphan');
    fs.mkdirSync(f3, { recursive: true });
    fs.writeFileSync(path.join(f3, 'plan.md'), '# Plan\n');
    fs.writeFileSync(path.join(f3, 'context.md'), '## Session Log\n- gate fix: PR #45\n');
    fs.writeFileSync(
      path.join(f3, 'tasks.md'),
      '## Release Steps\n- [ ] None\n\nStatus: merged to dev (7654321), not released\n'
    );

    const scan = scanDevTasks(tmp);
    assert.equal(scan.gitignored, true);
    assert.equal(scan.folders.length, 3);
    const folder1 = scan.folders.find((f) => f.issueNumber === 31);
    assert.equal(folder1.pendingReleasePr, 50);
    assert.deepEqual(folder1.releaseSteps, ['- [ ] deploy together with org/frontend#56']);

    const mapped = mapPrsToFolders(
      tmp,
      [
        { number: 41, title: 'Password reset', headRefName: 'feat/gh-31-password-reset', closesIssues: [31] },
        { number: 43, title: 'Cap sets', headRefName: 'fix/cap-sets', closesIssues: [] },
        { number: 45, title: 'Retry webhook', headRefName: 'feat/retry-webhook', closesIssues: [] },
      ],
      'dev'
    );

    assert.equal(mapped.mapped.length, 2);
    assert.equal(mapped.mapped[0].prNumber, 41);
    assert.equal(mapped.mapped[0].matchedBy, 'branch gh-31-');
    assert.equal(mapped.mapped[1].prNumber, 43);
    assert.equal(mapped.mapped[1].matchedBy, 'Session Log PR open (#43)');
    // PR #45 only appeared in a `gate fix: PR #45` back-reference, which must be ignored!
    assert.equal(mapped.unmappedPrs.length, 1);
    assert.equal(mapped.unmappedPrs[0].number, 45);
    assert.equal(mapped.unmappedUnreleasedFolders.length, 1);
    assert.match(mapped.unmappedUnreleasedFolders[0].folder, /2026-10-06-orphan/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('scanDevTasks: uses git check-ignore to detect ignore rules beyond root .gitignore', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dev-tasks-git-ignore-'));
  try {
    execFileSync('git', ['init', '-b', 'main'], { cwd: tmp, stdio: 'pipe' });
    assert.equal(scanDevTasks(tmp).gitignored, false);
    fs.appendFileSync(path.join(tmp, '.git/info/exclude'), '.claude/dev/\n');
    assert.equal(scanDevTasks(tmp).gitignored, true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('parseStatusLine: flags misplaced or duplicate Status: lines as invalid', () => {
  const misplaced = parseStatusLine(
    '## Tasks\n\nStatus: PR open (#41)\n\n- [ ] trailing note added after status\n'
  );
  assert.equal(misplaced.valid, false);
  assert.equal(misplaced.state, 'invalid');
  assert.match(misplaced.error, /Misplaced Status:/);

  const duplicate = parseStatusLine(
    'Status: in progress\nStatus: PR open (#41)\n'
  );
  assert.equal(duplicate.valid, false);
  assert.match(duplicate.error, /Multiple Status:/);
});

test('dev-tasks main(): CLI entry point covers status, map-prs, folder-path, and error codes', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dev-tasks-cli-'));
  try {
    assert.equal(devTasksMain(['--help']), 0);
    assert.equal(devTasksMain([]), 2);
    assert.equal(devTasksMain(['unknown']), 2);
    assert.equal(devTasksMain(['status', '--repo', path.join(tmp, 'missing')]), 2);

    assert.equal(
      devTasksMain(['folder-path', '--category', 'features', '--slug', 'my-feat', '--issue', '34', '--date', '2026-12-05']),
      0
    );
    assert.equal(
      devTasksMain(['folder-path', '--category', 'features', '--slug', 'Bad Slug']),
      1
    );

    const f1 = path.join(tmp, '.claude/dev/features/2026-10-04-gh-31-reset');
    fs.mkdirSync(f1, { recursive: true });
    fs.writeFileSync(path.join(tmp, '.gitignore'), '.claude/dev/\n');
    fs.writeFileSync(path.join(f1, 'plan.md'), '# Plan\n');
    fs.writeFileSync(path.join(f1, 'context.md'), '## Session Log\n');
    fs.writeFileSync(path.join(f1, 'tasks.md'), 'Status: PR open (#41)\n');

    assert.equal(devTasksMain(['status', '--repo', tmp, '--json']), 0);

    const prsPath = path.join(tmp, 'prs.json');
    fs.writeFileSync(
      prsPath,
      JSON.stringify([{ number: 41, title: 'Reset', headRefName: 'feat/gh-31-reset', closesIssues: [31] }])
    );
    assert.equal(devTasksMain(['map-prs', '--repo', tmp, '--prs-json', prsPath]), 0);

    // Misplaced status causes status CLI to exit 1
    fs.writeFileSync(path.join(f1, 'tasks.md'), 'Status: PR open (#41)\nExtra line\n');
    assert.equal(devTasksMain(['status', '--repo', tmp]), 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('mapPrsToFolders: parses "#N" strings and gh objects in closesIssues and skips cross-repo refs', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dev-tasks-issues-'));
  try {
    const git = (args) => execFileSync('git', args, { cwd: tmp, stdio: 'pipe' });
    git(['init', '-b', 'main']);
    git(['remote', 'add', 'origin', 'https://github.com/myorg/myrepo.git']);

    const f12 = path.join(tmp, '.claude/dev/features/2026-10-04-gh-12-local-item');
    const f31 = path.join(tmp, '.claude/dev/features/2026-10-05-gh-31-reset');
    const f42 = path.join(tmp, '.claude/dev/fixes/2026-10-06-gh-42-timeout');
    for (const dir of [f12, f31, f42]) {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'plan.md'), '# Plan\n');
      fs.writeFileSync(path.join(dir, 'context.md'), '## Session Log\n');
      fs.writeFileSync(path.join(dir, 'tasks.md'), 'Status: merged to dev (1234abc), not released\n');
    }

    const res = mapPrsToFolders(
      tmp,
      [
        { number: 101, title: 'Reset', headRefName: 'feat/reset', closesIssues: ['#31'] },
        {
          number: 102,
          title: 'Timeout',
          headRefName: 'fix/timeout',
          closesIssues: [{ number: 42, repository: { owner: { login: 'myorg' }, name: 'myrepo' } }],
        },
        {
          number: 103,
          title: 'Cross-repo string',
          headRefName: 'feat/xrepo-str',
          closesIssues: ['other/lib#12'],
        },
        {
          number: 104,
          title: 'Cross-repo object',
          headRefName: 'feat/xrepo-obj',
          closesIssues: [{ number: 12, repository: { nameWithOwner: 'other/lib' } }],
        },
      ],
      'dev'
    );

    assert.equal(res.mapped.length, 2);
    assert.equal(res.mapped[0].prNumber, 101);
    assert.match(res.mapped[0].folder, /gh-31-reset/);
    assert.equal(res.mapped[1].prNumber, 102);
    assert.match(res.mapped[1].folder, /gh-42-timeout/);
    assert.deepEqual(
      res.unmappedPrs.map((p) => p.number),
      [103, 104]
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('scanDevTasks & status CLI: falls back to main checkout .claude/dev/ from a linked git worktree', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dev-tasks-worktree-'));
  const mainRepo = path.join(tmp, 'main-repo');
  const worktreeDir = path.join(tmp, 'linked-wt');
  try {
    fs.mkdirSync(mainRepo, { recursive: true });
    const git = (args, cwd = mainRepo) => execFileSync('git', args, { cwd, stdio: 'pipe' });
    git(['init', '-b', 'main']);
    git(['config', 'user.email', 'test@example.com']);
    git(['config', 'user.name', 'Test']);
    fs.writeFileSync(path.join(mainRepo, '.gitignore'), '.claude/dev/\n');
    fs.writeFileSync(path.join(mainRepo, 'README.md'), '# Repo\n');
    git(['add', '.']);
    git(['commit', '-m', 'chore: init']);
    git(['worktree', 'add', '-b', 'feat/wt-test', worktreeDir]);

    // Gitignored .claude/dev/ exists only in mainRepo, NOT in worktreeDir
    const f1 = path.join(mainRepo, '.claude/dev/features/2026-12-05-gh-34-scripts');
    fs.mkdirSync(f1, { recursive: true });
    fs.writeFileSync(path.join(f1, 'plan.md'), '# Plan\n');
    fs.writeFileSync(path.join(f1, 'context.md'), '## Session Log\n');
    fs.writeFileSync(path.join(f1, 'tasks.md'), 'Status: PR open (#38)\n');

    const scan = scanDevTasks(worktreeDir);
    assert.equal(scan.exists, true);
    assert.equal(scan.gitignored, true);
    assert.equal(scan.folders.length, 1);
    assert.equal(scan.folders[0].issueNumber, 34);

    // Creating a task folder inside the worktree must NOT hide unreleased folders in mainRepo
    const wtFolder = path.join(worktreeDir, '.claude/dev/fixes/2026-12-06-gh-99-wt-fix');
    fs.mkdirSync(wtFolder, { recursive: true });
    fs.writeFileSync(path.join(wtFolder, 'plan.md'), '# Plan\n');
    fs.writeFileSync(path.join(wtFolder, 'context.md'), '## Session Log\n');
    fs.writeFileSync(
      path.join(wtFolder, 'tasks.md'),
      [
        '## Release Steps',
        '- [x] already applied in staging',
        '- None',
        '- [ ] enable feature flag on prod',
        '',
        'Status: in progress',
      ].join('\n')
    );

    const mergedScan = scanDevTasks(worktreeDir);
    assert.equal(mergedScan.folders.length, 2);
    assert.ok(mergedScan.folders.some((f) => f.issueNumber === 34));
    const wtScanned = mergedScan.folders.find((f) => f.issueNumber === 99);
    assert.ok(wtScanned);
    // Finished `- [x]` steps and `- None` lines must NOT be counted as open release steps
    assert.deepEqual(wtScanned.releaseSteps, ['- [ ] enable feature flag on prod']);

    assert.equal(devTasksMain(['status', '--repo', worktreeDir]), 0);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

const SCRIPT = path.join(__dirname, 'dev-tasks.js');

/** `main-repo/` with one commit and `linked-wt/`, a worktree of it. `ignored` puts the entry in that commit. */
function withWorktree(run, { ignored = true } = {}) {
  // git prints real paths, and macOS's temp folder is a symlink.
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dev-tasks-wt-')));
  const main = path.join(tmp, 'main-repo');
  const linked = path.join(tmp, 'linked-wt');
  const git = (args, cwd = main) => execFileSync('git', args, { cwd, stdio: 'pipe' });
  try {
    fs.mkdirSync(main);
    git(['init', '-b', 'main']);
    git(['config', 'user.email', 'test@example.com']);
    git(['config', 'user.name', 'Test']);
    fs.writeFileSync(path.join(main, '.gitignore'), ignored ? '.claude/dev/\n' : 'node_modules/\n');
    git(['add', '.']);
    git(['commit', '-m', 'chore: init']);
    git(['worktree', 'add', '-b', 'feat/wt', linked]);
    run({ tmp, main, linked, git });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

const cli = (cwd, ...args) => execFileSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8' });
const newFolder = (cwd) =>
  cli(cwd, 'folder-path', '--category', 'features', '--slug', 'coupons', '--issue', '12', '--date', '2026-12-20').trim();
const NEW_FOLDER = '.claude/dev/features/2026-12-20-gh-12-coupons/';

function writeTask(checkout, relPath, status) {
  const dir = path.join(checkout, relPath);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'plan.md'), '# Plan\n');
  fs.writeFileSync(path.join(dir, 'context.md'), '## Session Log\n');
  fs.writeFileSync(path.join(dir, 'tasks.md'), `${status}\n`);
}

test('folder-path: absolute in the main checkout from a linked worktree, relative in the main checkout', () => {
  withWorktree(({ main, linked, git }) => {
    assert.equal(newFolder(main), NEW_FOLDER);
    assert.equal(newFolder(linked), `${main}/${NEW_FOLDER}`);
    const sub = path.join(linked, 'src');
    fs.mkdirSync(sub);
    assert.equal(newFolder(sub), `${main}/${NEW_FOLDER}`);

    // The bug: a folder made from the worktree went away with it.
    writeTask(linked, path.relative(linked, newFolder(linked)), 'Status: in progress');
    assert.match(cli(main, 'status'), new RegExp(`^- ${NEW_FOLDER.slice(0, -1)}: Status: in progress$`, 'm'));
    fs.rmdirSync(sub);
    git(['worktree', 'remove', linked]);
    assert.ok(fs.existsSync(path.join(main, NEW_FOLDER, 'plan.md')));
  });
});

test("folder-path: relative outside a git repo, and in a bare repo's worktree, which has no main checkout", () => {
  withWorktree(({ tmp, main, git }) => {
    assert.equal(newFolder(tmp), NEW_FOLDER);
    // `proj/.git` is the layout where the folder above the git dir looks like a checkout.
    for (const bare of ['repo.git', 'proj/.git']) {
      const wt = path.join(tmp, `wt-of-${path.basename(bare)}`);
      git(['clone', '--bare', main, path.join(tmp, bare)], tmp);
      git(['worktree', 'add', wt, 'main'], path.join(tmp, bare));
      assert.equal(newFolder(wt), NEW_FOLDER, bare);
      assert.equal(scanDevTasks(wt).taskCheckout, wt, bare);
    }
  });
});

test('status and map-prs: from a linked worktree, say which checkout each folder is in', () => {
  withWorktree(({ tmp, main, linked }) => {
    const inMain = '.claude/dev/features/2026-12-05-gh-34-scripts';
    const inLinked = '.claude/dev/fixes/2026-12-06-gh-99-wt-fix';
    const orphan = '.claude/dev/chores/2026-12-07-orphan';
    writeTask(main, inMain, 'Status: PR open (#38)');
    writeTask(main, orphan, 'Status: merged to dev (1234abc), not released');
    writeTask(linked, inLinked, 'Status: in progress');

    const status = cli(linked, 'status');
    assert.ok(status.includes(`\nMain checkout, where task folders live: ${main}\n`), status);
    assert.ok(status.includes(`\n- ${main}/${inMain}: Status: PR open (#38)\n`), status);
    assert.ok(status.includes(`\n- ${inLinked}: Status: in progress\n`), status);
    assert.ok(cli(main, 'status').includes(`\n- ${inMain}: Status: PR open (#38)\n`));

    const prs = path.join(tmp, 'prs.json');
    fs.writeFileSync(prs, JSON.stringify([
      { number: 38, title: 'Scripts', headRefName: 'feat/gh-34-scripts' },
      { number: 100, title: 'Fix', headRefName: 'fix/gh-99-wt-fix' },
    ]));
    const mapped = JSON.parse(cli(linked, 'map-prs', '--prs-json', prs, '--json'));
    assert.deepEqual(mapped.mapped.map((m) => m.folder), [`${main}/${inMain}`, inLinked]);
    assert.deepEqual(mapped.unmappedUnreleasedFolders.map((f) => f.folder), [`${main}/${orphan}`]);

    writeTask(linked, '.claude/dev/fixes/2026-12-08-gh-34-more', 'Status: in progress');
    const ambiguous = JSON.parse(cli(linked, 'map-prs', '--prs-json', prs, '--json')).ambiguousPrs;
    assert.deepEqual(ambiguous[0].folders, [`${main}/${inMain}`, '.claude/dev/fixes/2026-12-08-gh-34-more']);
  });
});

test('status: the gitignore check covers the checkout the folder is written to', () => {
  withWorktree(({ main, linked }) => {
    // The entry is on the worktree's branch only, so a folder in the main checkout could be committed.
    fs.writeFileSync(path.join(linked, '.gitignore'), '.claude/dev/\n');
    assert.deepEqual(scanDevTasks(linked).notIgnoredIn, [main]);
    assert.ok(cli(linked, 'status').startsWith(`.claude/dev/ gitignored: NO (add .claude/dev/ to ${main}/.gitignore)\n`));
    assert.ok(cli(main, 'status').startsWith('.claude/dev/ gitignored: NO (add .claude/dev/ to .gitignore)\n'));

    // The other way round, the worktree matters only while it still holds folders.
    fs.writeFileSync(path.join(main, '.gitignore'), '.claude/dev/\n');
    fs.writeFileSync(path.join(linked, '.gitignore'), '');
    assert.equal(scanDevTasks(linked).gitignored, true);
    writeTask(linked, '.claude/dev/fixes/2026-12-06-old', 'Status: in progress');
    assert.deepEqual(scanDevTasks(linked).notIgnoredIn, [linked]);
  }, { ignored: false });
});

test('folder-path: on Windows, relative in the main checkout and with forward slashes from a worktree', (t) => {
  // Git prints `C:/repo` there, and Node's path functions give `C:\repo`.
  const childProcess = require('node:child_process');
  for (const fn of ['resolve', 'dirname', 'basename']) t.mock.method(path, fn, path.win32[fn]);
  const realSep = path.sep;
  path.sep = path.win32.sep;
  t.mock.method(fs, 'existsSync', () => true);
  let top;
  let commonDir;
  t.mock.method(childProcess, 'execFileSync', (_cmd, args) =>
    ({ '--show-toplevel': top, '--git-common-dir': commonDir, '--is-bare-repository': 'false' })[args[1]]);
  const printed = [];
  t.mock.method(console, 'log', (line) => printed.push(line));
  const id = require.resolve('./dev-tasks');
  const cached = require.cache[id];
  delete require.cache[id];
  try {
    const { main } = require('./dev-tasks');
    const args = ['folder-path', '--category', 'features', '--slug', 'coupons', '--issue', '12', '--date', '2026-12-20'];
    [top, commonDir] = ['C:/repo', 'C:/repo/.git'];
    main(args);
    [top, commonDir] = ['C:/wt', 'C:/repo/.git'];
    main(args);
  } finally {
    path.sep = realSep;
    require.cache[id] = cached;
  }
  assert.deepEqual(printed, [NEW_FOLDER, `C:/repo/${NEW_FOLDER}`]);
});
