#!/bin/sh
# The unit tests, then the browser and CLI black-box tests, in CI's Linux (tests/ci/Dockerfile), with CI's 4 CPUs:
# fonts, Chromium's packages and the load are CI's, not this computer's.
#   npm run blackbox:ci                 both whole suites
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
files="${*:-}"
unit=; [ -n "$files" ] || { unit="node --test tests/*.test.mjs && mkdir -p /bsd && ln -sf \$(command -v original-awk) /bsd/awk && PATH=/bsd:\$PATH node --test tests/recorder-golden.test.mjs tests/recorder.test.mjs tests/import.test.mjs tests/statusline.test.mjs &&"; files="tests/blackbox/*.test.mjs"; }
git ls-files -co --exclude-standard -z | tar --null -T - -cf - | docker run --rm -i --cpus=4 --memory=16g "$tag" sh -c "
  mkdir /w && cd /w && tar -xf - && ln -s /deps/node_modules node_modules &&
  CI=true $unit WORKSTUB_DEV=1 CI=true node --test --test-concurrency=6 --test-timeout=90000 $files"
