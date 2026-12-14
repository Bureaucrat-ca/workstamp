#!/bin/sh
# Every suite before a push, as CI runs them, with the black-box suite three times: a test that
# fails once is a race to fix, not a rerun. Real agents too when the plugin's files changed.
# Usage: sh scripts/precheck.sh [base]   (base: what the branch is compared with, origin/main)
set -u
base=${1:-origin/main}
fail=0
step() { printf '== %s\n' "$1"; shift; out=$("$@" 2>&1); code=$?; printf '%s\n' "$out" | grep -E '^# (pass|fail)|^not ok' ; [ $code -eq 0 ] || fail=1; }
step "unit" npm test
for i in 1 2 3; do step "blackbox run $i" npm run blackbox; done
step "CI copy (Ubuntu, PowerShell, BSD awk)" npm run blackbox:ci
if git diff --name-only "$base"...HEAD | grep -qE '^(hooks|skills|bin|\.claude-plugin|\.codex-plugin|lib/statusline)'; then
  if [ -f .env ]; then set -a; . ./.env; set +a; fi
  step "real agents" env WORKSTUB_DEV=1 WORKSTUB_REAL_AGENTS=1 sh scripts/with-tmp.sh node --test tests/blackbox/agents.test.mjs
fi
[ $fail -eq 0 ] && echo "== all green" || echo "== FAILED: fix before pushing"
exit $fail
