#!/bin/sh
# CI's Linux jobs (tests/ci/Dockerfile, .github/workflows/test.yml) in a container: fonts, Chromium's
# packages and the load are CI's, not this computer's.
#   npm run blackbox:ci                 every job, one after another
#   npm run blackbox:ci -- --part unit|bsd-awk|1/3|2/3|3/3 [--cpus N]   one job (scripts/precheck.sh
#                                       runs the five at once)
#   npm run blackbox:ci -- tests/blackbox/layout.test.mjs    some files
# The image is rebuilt only when package-lock.json or the Dockerfile changes. Uncommitted files are tested too.
set -eu
cd "$(dirname "$0")/../.."
tag="workstub-ci:$(cat package-lock.json tests/ci/Dockerfile | sha256sum | cut -c1-12)"
if ! docker image inspect "$tag" >/dev/null 2>&1; then
  tar -cf - package.json package-lock.json tests/ci/Dockerfile | docker build -q -t "$tag" -f tests/ci/Dockerfile - >/dev/null
  # Older images (2.5 GB each) go: they filled the disk once.
  docker images --format '{{.Repository}}:{{.Tag}}' | grep '^workstub-ci:' | grep -vx "$tag" | xargs -r docker rmi >/dev/null 2>&1 || true
fi
UNIT="node --test tests/*.test.mjs"
BSD="mkdir -p /bsd && ln -sf \$(command -v original-awk) /bsd/awk && PATH=/bsd:\$PATH node --test tests/recorder-golden.test.mjs tests/recorder.test.mjs tests/import.test.mjs tests/statusline.test.mjs"
black() { echo "WORKSTUB_DEV=1 node --test --test-concurrency=6 --test-timeout=90000 $1 tests/blackbox/*.test.mjs"; }
cpus=
case "${1:-}" in
  --part)
    case "$2" in unit) cmd=$UNIT ;; bsd-awk) cmd=$BSD ;; [123]/3) cmd=$(black "--test-shard=$2") ;; *) echo "--part is unit, bsd-awk, 1/3, 2/3 or 3/3" >&2; exit 2 ;; esac
    [ "${3:-}" = --cpus ] && cpus=$4 ;;
  "") cmd="$UNIT && $BSD && $(black "")" ;;
  *) cmd="WORKSTUB_DEV=1 node --test --test-concurrency=6 --test-timeout=90000 $*" ;;
esac
git ls-files -co --exclude-standard -z | tar --null -T - -cf - | docker run --rm -i ${cpus:+--cpus="$cpus"} --memory=8g "$tag" sh -c "
  mkdir /w && cd /w && tar -xf - && ln -s /deps/node_modules node_modules && export CI=true && $cmd"
