#!/bin/sh
# Builds standalone workstamp executables (no Node needed) into dist/, plus SHA256SUMS.
# Needs bun (https://bun.sh). Usage: scripts/build.sh [os-arch ...]   (default: all five)
set -eu
cd "$(dirname "$0")/.."
BUN=${BUN:-bun}
targets=${*:-"linux-x64 linux-arm64 darwin-x64 darwin-arm64 windows-x64"}
rm -rf dist && mkdir -p dist
# The app's page goes inside the binary (lib/app-server.mjs reads it from here when site/ isn't there).
"$BUN" -e 'const fs=require("fs");const o={};for(const f of ["app.html","app.js","site.css","favicon.svg"])o[f]=fs.readFileSync("site/"+f,"utf8");fs.writeFileSync("lib/app-assets.gen.mjs","export default "+JSON.stringify(o)+";\n")'
for t in $targets; do
  ext=""; [ "${t%%-*}" = windows ] && ext=".exe"
  "$BUN" build bin/workstamp.mjs --compile --minify --target="bun-$t" --outfile "dist/workstamp-$t$ext"
done
cd dist
if command -v sha256sum >/dev/null 2>&1; then sha256sum workstamp-* > SHA256SUMS
else shasum -a 256 workstamp-* > SHA256SUMS; fi
cat SHA256SUMS
