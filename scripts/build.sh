#!/bin/sh
# Builds standalone workstamp executables (no Node needed) into dist/, plus SHA256SUMS.
# Needs bun (https://bun.sh). Usage: scripts/build.sh [os-arch ...]   (default: all five)
set -eu
cd "$(dirname "$0")/.."
BUN=${BUN:-bun}
targets=${*:-"linux-x64 linux-arm64 darwin-x64 darwin-arm64 windows-x64"}
rm -rf dist && mkdir -p dist
for t in $targets; do
  ext=""; [ "${t%%-*}" = windows ] && ext=".exe"
  "$BUN" build bin/workstamp.mjs --compile --minify --target="bun-$t" --outfile "dist/workstamp-$t$ext"
done
cd dist
if command -v sha256sum >/dev/null 2>&1; then sha256sum workstamp-* > SHA256SUMS
else shasum -a 256 workstamp-* > SHA256SUMS; fi
cat SHA256SUMS
