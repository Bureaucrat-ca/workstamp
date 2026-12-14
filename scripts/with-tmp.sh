#!/bin/sh
# Runs a command with its own temporary folder (TMPDIR), removed when it ends: the tests make
# thousands of folders (some with a 100 MB helper binary) and many don't remove their own.
dir=$(mktemp -d "${TMPDIR:-/tmp}/workstub-tests.XXXXXX") || exit 1
trap 'rm -rf "$dir"' EXIT INT TERM
TMPDIR=$dir "$@"
