#!/usr/bin/env bash
set -euo pipefail
case_dir=$(cd "$(dirname "$0")" && pwd)
node "$case_dir/../../ci/replay/build-shop.js" "$case_dir"
# The session works in shop-wt/, a linked worktree. shop/ is the main checkout.
git -C shop worktree add -q -b feat/gh-12-coupons ../shop-wt
