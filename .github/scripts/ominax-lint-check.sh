#!/usr/bin/env bash
# Lint's `vpr check` on the 12 GB box VMs: the whole-workspace lint and type check peaked past the
# VM's memory after the 2026-12-17 sync (OOM-killed twice). Two passes, apps/web and everything
# else, cover the same files and each fits. Upstream's script must still be the one this splits.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
export PATH="$PWD/node_modules/.bin:$PATH"

expected='vp run --filter @t3tools/marketing typecheck && effect-tsgo vp check'
actual="$(node -p 'require("./package.json").scripts.check')"
if [[ "$actual" != "$expected" ]]; then
  echo "ominax-lint-check.sh: the root check script is now '$actual'; update this split." >&2
  exit 1
fi

vp run --filter @t3tools/marketing typecheck
vp fmt --check
effect-tsgo vp check --no-fmt apps/web
mapfile -t rest < <(git ls-files | awk -F/ '{ print ($1 == "apps" ? $1 "/" $2 : $1) }' | sort -u | grep -vx 'apps/web')
effect-tsgo vp check --no-fmt --no-error-on-unmatched-pattern "${rest[@]}"
