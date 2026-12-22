#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
app=${1:-ReverseMaxxing.app}
test -f "$app/Contents/Resources/reversemaxxing/engine.py" || { echo "Use port/rebuild.sh in a new directory" >&2; exit 2; }
export PYTHONHASHSEED=0 PYTHONDONTWRITEBYTECODE=1 SOURCE_DATE_EPOCH=1704067200 TZ=UTC
mkdir -p "$app/Contents/MacOS" build/module-cache
cp port/Info.plist "$app/Contents/Info.plist"
python3 -B tools/mac/normalize.py "$app"
python3 -B tools/mac/dependencies.py generate "$app"
# Named intermediate paths prevent the linker hashing random object names into LC_UUID.
xcrun swiftc -swift-version 5 -target arm64-apple-macosx14.0 -O -whole-module-optimization \
  -file-prefix-map "$PWD=." -module-name ReverseMaxxing -module-cache-path build/module-cache \
  -emit-object port/main.swift port/window_checks.swift port/documents.swift -o build/ReverseMaxxing.o
xcrun swiftc -target arm64-apple-macosx14.0 -Xlinker -reproducible -framework AppKit -framework WebKit \
  build/ReverseMaxxing.o -o "$app/Contents/MacOS/ReverseMaxxing"
/usr/bin/strip -x "$app/Contents/MacOS/ReverseMaxxing"
codesign --force --sign - --timestamp=none "$app"
codesign --verify --strict --verbose=2 "$app"
