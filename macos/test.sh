#!/bin/sh
# Unit check for the double right ⌘ detector. Builds only the pure detector and
# its checks into a temporary directory and runs them. Needs no Input Monitoring
# or other permission, creates no event tap, installs and launches nothing.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
out="${TMPDIR:-/tmp}/quick-pi-tests"
cache="${TMPDIR:-/tmp}/quick-pi-module-cache"
mkdir -p "$out" "$cache"
swiftc -swift-version 5 -module-cache-path "$cache" \
  "$here/QuickPi/RightCommandDoubleTap.swift" \
  "$here/Tests/main.swift" \
  -o "$out/right-command-double-tap-check"
"$out/right-command-double-tap-check"
