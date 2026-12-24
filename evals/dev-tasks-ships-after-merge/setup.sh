#!/usr/bin/env bash
set -euo pipefail
case_dir=$(cd "$(dirname "$0")" && pwd)
node "$case_dir/../../ci/replay/build-shop.js" "$case_dir"

# The commit phase 2 starts from is new in every build.
start=$(git -C shop rev-parse feat/gh-12-coupons)
notes=shop/.claude/dev/features/2026-12-20-gh-12-coupons/context.md
sed -i "s/<phase 1's last commit>/$start/" "$notes"
grep -q "$start" "$notes"
