#!/bin/sh
# Builds standalone workstub executables (no Node needed) into dist/ (or $DIST), plus SHA256SUMS.
# Needs bun (https://bun.sh), the version in .bun-version (the release is built with exactly that
# one). Usage: scripts/build.sh [os-arch ...]   (default: all five)
set -eu
cd "$(dirname "$0")/.."
BUN=${BUN:-bun}
want=$(cat .bun-version)
have=$("$BUN" --version)
[ "$have" = "$want" ] || { echo "build.sh: needs bun $want (.bun-version), this is $have" >&2; exit 1; }
DIST=${DIST:-dist}
targets=${*:-"linux-x64 linux-arm64 darwin-x64 darwin-arm64 windows-x64"}
rm -rf "$DIST" && mkdir -p "$DIST"
for t in $targets; do
  ext=""; [ "${t%%-*}" = windows ] && ext=".exe"
  # The helper runs in folders other people wrote (the agent's project): it must never read a
  # bunfig.toml (preload runs code) or .env (WORKSTUB_API, WORKSTUB_HOME) from where it starts.
  # It trusts the computer's certificate authorities (macOS keychains, Windows' store, OpenSSL's
  # on Linux), as curl and browsers do, so it works behind a VPN or proxy that inspects TLS.
  "$BUN" build bin/workstub.mjs --compile --minify --target="bun-$t" \
    --no-compile-autoload-dotenv --no-compile-autoload-bunfig \
    --no-compile-autoload-tsconfig --no-compile-autoload-package-json \
    --compile-exec-argv=--use-system-ca \
    --outfile "$DIST/workstub-$t$ext"
done
cd "$DIST"
# Each compressed too (about 40% of the size), for launchers that can decompress: bin/workstub.
for f in workstub-*; do gzip -9 -n -c "$f" > "$f.gz"; done
if command -v sha256sum >/dev/null 2>&1; then sha256sum workstub-* > SHA256SUMS
else shasum -a 256 workstub-* > SHA256SUMS; fi
cat SHA256SUMS
