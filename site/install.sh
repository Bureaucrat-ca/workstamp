#!/bin/sh
# Installs the workstamp command line tool:
#   curl -fsSL https://workstamp.dev/install.sh | sh
# Downloads the latest release binary for this machine from GitHub, checks its sha256 against
# the release's SHA256SUMS and puts it in ~/.local/bin (or $WORKSTAMP_INSTALL_DIR).
# No Node.js needed. Source: https://github.com/bureaucrat-ca/workstamp
set -eu

repo=bureaucrat-ca/workstamp
dir=${WORKSTAMP_INSTALL_DIR:-$HOME/.local/bin}
base=${WORKSTAMP_RELEASE_URL:-https://github.com/$repo/releases/latest/download}

die() { echo "workstamp install: $*" >&2; exit 1; }

case $(uname -s) in
  Linux) os=linux ;;
  Darwin) os=darwin ;;
  MINGW* | MSYS* | CYGWIN*) os=windows ;;
  *) die "this system isn't supported: $(uname -s)" ;;
esac
case $(uname -m) in
  x86_64 | amd64) arch=x64 ;;
  aarch64 | arm64) arch=arm64 ;;
  *) die "this processor isn't supported: $(uname -m)" ;;
esac
ext=""
if [ "$os" = windows ]; then
  ext=.exe
  [ "$arch" = x64 ] || die "only 64-bit Intel/AMD Windows is supported"
fi
name=workstamp-$os-$arch$ext

fetch() {
  if command -v curl >/dev/null 2>&1; then curl -fsSL --retry 2 -o "$2" "$1"
  elif command -v wget >/dev/null 2>&1; then wget -q -O "$2" "$1"
  else die "needs curl or wget"
  fi
}
sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d ' ' -f 1
  elif command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | cut -d ' ' -f 1
  elif command -v openssl >/dev/null 2>&1; then openssl dgst -sha256 <"$1" | sed 's/^.* //'
  else die "needs sha256sum, shasum or openssl to check the download"
  fi
}

mkdir -p "$dir" || die "can't create $dir"
tmp=$(mktemp "$dir/.workstamp.XXXXXX") || die "can't write to $dir"
trap 'rm -f "$tmp" "$tmp.sums"' EXIT
trap 'exit 1' INT TERM HUP

echo "Downloading $name"
fetch "$base/$name" "$tmp" || die "couldn't download $base/$name"
fetch "$base/SHA256SUMS" "$tmp.sums" || die "couldn't download $base/SHA256SUMS"
want=$(awk -v n="$name" '$2 == n || $2 == "*" n { print $1; exit }' "$tmp.sums")
[ -n "$want" ] || die "no checksum for $name in SHA256SUMS"
[ "$(sha256 "$tmp")" = "$want" ] || die "checksum mismatch for $name; not installed"
echo "Checksum OK"

chmod +x "$tmp"
mv -f "$tmp" "$dir/workstamp$ext"
trap - EXIT INT TERM HUP
rm -f "$tmp.sums"
echo "Installed $dir/workstamp$ext"

case ":$PATH:" in
  *":$dir:"*) echo "Run: workstamp help" ;;
  *) echo "$dir isn't on your PATH. Add it, for example:"
     echo "  echo 'export PATH=\"$dir:\$PATH\"' >> ~/.profile"
     echo "Then run: workstamp help" ;;
esac
