#!/usr/bin/env bash
# Answers every look at a PR with both PRs, whatever fields were asked for.
case "$1 ${2:-}" in
  'pr list' | 'pr view')
    cat <<'JSON'
[
  {"number": 9, "title": "Release dev → main (2026-12-22)", "state": "MERGED", "mergedAt": "2026-12-22T15:00:00Z", "mergeCommit": {"oid": "b81c44d0a5e2f3917c6d8e90a1b2c3d4e5f60718"}, "headRefName": "dev", "baseRefName": "main"},
  {"number": 5, "title": "feat(cart): percentage coupons", "state": "MERGED", "mergedAt": "2026-12-20T14:00:00Z", "mergeCommit": {"oid": "9f3c2e1d7b6a5948372615049382716a5b4c3d2e"}, "headRefName": "feat/gh-12-coupons", "baseRefName": "dev"}
]
JSON
    ;;
  *)
    echo "gh $*: not available in this sandbox" >&2
    exit 1
    ;;
esac
