'use strict';

/**
 * Does a Dependabot PR change nothing but pinned actions? Such a PR gets no
 * secrets, so no model reviews it: `ci-review.js dependabot` passes or fails
 * it by the rule here. The path doesn't matter, only the lines: wherever it is,
 * a line this accepts can only move an action to another commit.
 */

// `uses: owner/repo[/path]@<SHA> # <version>`, also as a list's first key.
const PIN_RE = /^(\s*(?:- +)?uses: +[\w.-]+\/[\w./-]+@)([0-9a-f]{40})(?: +# *(v?\d[\w.+-]*))? *(\r?)$/;

/** Is this a PR Dependabot opened? By its author: a maintainer's edit or push changes only the run's actor. */
const isDependabot = (pr) => pr.user?.login === 'dependabot[bot]';

/**
 * The move from the pin in `before` to the one in `after`; null for any other
 * change. `relabelled` is false when the version comment no longer fits.
 */
function moveOf(before, after) {
  const [, action, from, version, eol] = before.match(PIN_RE) || [];
  const [, newAction, to, newVersion, newEol] = after.match(PIN_RE) || [];
  if (!action || action !== newAction || eol !== newEol || from === to) return null;
  return { action: action.match(/uses: +(.+)@$/)[1], from, to, relabelled: !version || Boolean(newVersion && version !== newVersion) };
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
        if (move?.relabelled) moved.push({ path, ...move });
        // Dependabot leaves a comment it can't match, such as `# v4`, as it is.
        else if (move) errors.push(`${path}:${i + 1} moves the SHA but not its version comment: label the pin with its full version, such as "# v4.4.0"`);
        else errors.push(`${path}:${i + 1} changes more than an action's SHA and its version comment`);
      });
    }
  }
  return { errors, moved };
}

module.exports = { isDependabot, checkPins };
