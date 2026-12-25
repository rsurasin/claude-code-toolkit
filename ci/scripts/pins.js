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

/** Is `after` the pin in `before`, moved to another commit and labelled so? */
function movesPin(before, after) {
  const [, action, sha, version, eol] = before.match(PIN_RE) || [];
  const [, newAction, newSha, newVersion, newEol] = after.match(PIN_RE) || [];
  return Boolean(action && action === newAction && eol === newEol && sha !== newSha && (!version || (newVersion && version !== newVersion)));
}

/**
 * Why the changes are more than moved pins; empty when they aren't. `entries`
 * are parseRawDiff's, and `read(path)` gives a file's text before and after.
 */
function pinErrors(entries, read) {
  if (!entries.length) return ['the PR changes nothing'];
  return entries.flatMap(({ path, srcMode, dstMode }) => {
    if (!/\.ya?ml$/.test(path)) return [`${path} is not a YAML file`];
    if (srcMode !== dstMode || !srcMode.startsWith('100')) return [`${path} is added, deleted, or changes its type or mode`];
    const [old, now] = read(path).map((text) => text.split('\n'));
    if (old.length !== now.length) return [`${path} gains or loses lines`];
    return old.flatMap((line, i) => (line === now[i] || movesPin(line, now[i]) ? [] : [`${path}:${i + 1} changes more than an action's SHA and its version comment`]));
  });
}

module.exports = { isDependabot, pinErrors };
