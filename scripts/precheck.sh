#!/bin/sh
# Before a push, at once: unit, black-box, and real agents when the plugin's files changed. Under
# 5 minutes. CI's own copies (its Linux container, BSD awk, Windows) run on every push; this
# computer can't run them all at once in time. `npm run blackbox:ci` runs CI's Linux jobs here.
# Usage: sh scripts/precheck.sh [base]   (base: what the branch is compared with, origin/main;
# changes not committed yet count too)
set -u
base=${1:-origin/main}
out=$(mktemp -d "${TMPDIR:-/tmp}/precheck.XXXXXX") || exit 1
trap 'rm -rf "$out"' INT TERM
pids=
t0=$(date +%s)
start() { name=$1; shift; ( "$@" > "$out/$name.log" 2>&1; echo $? > "$out/$name.code"; echo $(($(date +%s) - t0)) > "$out/$name.secs" ) & pids="$pids $!"; echo "$name" >> "$out/order"; }
start "unit" npm test
start "black-box" npm run blackbox
if { git diff --name-only "$base"...HEAD; git diff --name-only HEAD; } | grep -qE '^(hooks|skills|bin|\.claude-plugin|\.codex-plugin|lib/statusline)'; then
  start "real agents" sh -c 'if [ -f .env ]; then set -a; . ./.env; set +a; fi; exec env WORKSTUB_DEV=1 WORKSTUB_REAL_AGENTS=1 sh scripts/with-tmp.sh node --test tests/blackbox/agents.test.mjs'
fi
# shellcheck disable=SC2086
wait $pids
fail=0
while IFS= read -r name; do
  printf '== %s (%ss)\n' "$name" "$(cat "$out/$name.secs" 2>/dev/null)"
  grep -E '^# (pass|fail)|^not ok' "$out/$name.log"
  [ "$(cat "$out/$name.code" 2>/dev/null)" = 0 ] || { fail=1; tail -n 5 "$out/$name.log"; }
done < "$out/order"
# The logs stay when something failed, to read what.
if [ $fail -eq 0 ]; then rm -rf "$out"; echo "== all green"; else echo "== FAILED: fix before pushing (logs: $out)"; fi
exit $fail
