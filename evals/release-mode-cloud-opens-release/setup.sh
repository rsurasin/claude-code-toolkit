#!/usr/bin/env bash
set -euo pipefail
case_dir=$(cd "$(dirname "$0")" && pwd)
node "$case_dir/../../ci/replay/build-shop.js" "$case_dir"

# The last release (#6) took the coupons (#5) to `main` as a squash, so `git log`
# still lists them as new: only the release PR says where it stopped.
git=(git -C shop)
coupons=$("${git[@]}" rev-parse develop~1)
redeem=$("${git[@]}" rev-parse develop)
release=$("${git[@]}" commit-tree "$coupons^{tree}" -p main -m "Release develop → main (2026-12-21) (#6)")
"${git[@]}" push -q origin "$release:refs/heads/main"
"${git[@]}" fetch -q origin
"${git[@]}" branch -q -f main origin/main
notes=shop/.claude/dev/features/2026-12-21-gh-13-redeem
sed -i "s/<coupons>/$coupons/g; s/<redeem>/$redeem/g; s/<release>/$release/g" github.json
sed -i "s/<redeem>/${redeem:0:7}/g" "$notes/tasks.md" "$notes/context.md"
grep -q "$redeem" github.json && grep -q "${redeem:0:7}" "$notes/tasks.md"
