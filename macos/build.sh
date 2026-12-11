#!/bin/sh
# Build Quick Pi.app into macos/build/. Does not install or launch anything.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
app="$here/build/Quick Pi.app"
rm -rf "$app"
mkdir -p "$app/Contents/MacOS"
cache="${TMPDIR:-/tmp}/quick-pi-module-cache"
mkdir -p "$cache"
swiftc -O -swift-version 5 -module-cache-path "$cache" \
  -framework Cocoa -framework WebKit -framework Carbon \
  "$here/QuickPi/main.swift" \
  "$here/QuickPi/RightCommandDoubleTap.swift" \
  "$here/QuickPi/RightCommandListener.swift" \
  -o "$app/Contents/MacOS/QuickPi"
cp "$here/QuickPi/Info.plist" "$app/Contents/Info.plist"
plutil -lint "$app/Contents/Info.plist" >/dev/null
codesign --force --sign - "$app"
echo "$app"
