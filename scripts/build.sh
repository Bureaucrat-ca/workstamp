#!/bin/sh
# Builds standalone workstub executables (no Node needed) into dist/, plus SHA256SUMS.
# Needs bun (https://bun.sh). Usage: scripts/build.sh [os-arch ...]   (default: all five)
set -eu
cd "$(dirname "$0")/.."
BUN=${BUN:-bun}
targets=${*:-"linux-x64 linux-arm64 darwin-x64 darwin-arm64 windows-x64"}
rm -rf dist && mkdir -p dist
for t in $targets; do
  ext=""; [ "${t%%-*}" = windows ] && ext=".exe"
  "$BUN" build bin/workstub.mjs --compile --minify --target="bun-$t" --outfile "dist/workstub-$t$ext"
done
cd dist
if command -v sha256sum >/dev/null 2>&1; then sha256sum workstub-* > SHA256SUMS
else shasum -a 256 workstub-* > SHA256SUMS; fi
cat SHA256SUMS
