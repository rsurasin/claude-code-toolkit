'use strict';

/**
 * Does a Dependabot PR change nothing but pinned actions? Such a PR gets no
 * secrets, so no model reviews it: `ci-review.js dependabot` passes or fails
 * it by the rule here. The path doesn't matter, only the lines: wherever it is,
 * a line this accepts can only move an action to another commit, and that has
 * to be the commit the action's own repo tags with the version in the comment.
 */

// `uses: owner/repo[/path]@<SHA> # <version>`, also as a list's first key.
const PIN_RE = /^(\s*(?:- +)?uses: +[\w.-]+\/[\w./-]+@)([0-9a-f]{40})(?: +# *(v?\d[\w.+-]*))? *(\r?)$/;

/** Is this a PR Dependabot opened? By its author: a maintainer's edit or push changes only the run's actor. */
const isDependabot = (pr) => pr.user?.login === 'dependabot[bot]';

/**
 * The move from the pin in `before` to the one in `after`; null for any other
 * change. `relabelled` is false when no new version comment came with it.
 */
function moveOf(before, after) {
  const [, action, from, version, eol] = before.match(PIN_RE) || [];
  const [, newAction, to, newVersion, newEol] = after.match(PIN_RE) || [];
  if (!action || action !== newAction || eol !== newEol || from === to) return null;
  return { action: action.match(/uses: +(.+)@$/)[1], from, to, version: newVersion, relabelled: Boolean(newVersion && version !== newVersion) };
}

/**
 * The pins a diff moves, and `errors`: whatever else it changes. `entries` are
 * parseRawDiff's, and `read(path)` gives a file's text before and after.
 */
function checkPins(entries, read) {
  const errors = entries.length ? [] : ['the PR changes nothing'];
  const moved = [];
  for (const { path, srcMode, dstMode } of entries) {
    if (!/\.ya?ml$/.test(path)) errors.push(`${path} is not a YAML file`);
    else if (srcMode !== dstMode || !srcMode.startsWith('100')) errors.push(`${path} is added, deleted, or changes its type or mode`);
    else {
      const [old, now] = read(path).map((text) => text.split('\n'));
      if (old.length !== now.length) errors.push(`${path} gains or loses lines`);
      else old.forEach((line, i) => {
        if (line === now[i]) return;
        const move = moveOf(line, now[i]);
        if (move?.relabelled) moved.push({ path, line: i + 1, ...move });
        // Dependabot leaves a comment it can't match, such as `# v4`, as it is.
        else if (move) errors.push(`${path}:${i + 1} moves the SHA but not its version comment: label the pin with its full version, such as "# v4.4.0"`);
        else errors.push(`${path}:${i + 1} changes more than an action's SHA and its version comment`);
      });
    }
  }
  return { errors, moved };
}

/**
 * The moved pins whose SHA isn't the commit their version tag names.
 * `listTag(repo, tag)` gives `git ls-remote`'s lines for the tag, or null when
 * they can't be read. An annotated tag's commit is on its `^{}` line.
 */
function checkTags(moved, listTag) {
  return moved.flatMap(({ path, line, action, to, version }) => {
    const repo = action.split('/').slice(0, 2).join('/');
    const lines = listTag(repo, version);
    if (lines === null) return [`${path}:${line} can't be checked: the tags of ${repo} can't be read. Run the job again`];
    const refs = new Map(lines.split('\n').map((l) => l.split('\t').reverse()));
    const commit = refs.get(`refs/tags/${version}^{}`) || refs.get(`refs/tags/${version}`);
    if (!commit) return [`${path}:${line} is labelled ${version}, and ${repo} has no such tag: label the pin with the tag's exact name`];
    return commit === to ? [] : [`${path}:${line} is labelled ${version}, but ${repo} has that tag on ${commit}: don't merge this before you know why`];
  });
}

module.exports = { isDependabot, checkPins, checkTags };
