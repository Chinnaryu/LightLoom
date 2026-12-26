#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
FORCE=0
if [[ "${1:-}" == "--force" ]]; then FORCE=1; shift; fi
target="${1:-$HOME/Applications/LightLoom.app}"
if [[ -e "$target" || -L "$target" ]]; then
  if [[ "$FORCE" -eq 1 ]]; then
    rm -rf "$target"
  else
    echo "중단 · 이미 존재합니다 $target (덮어쓰려면 --force 사용)" >&2
    exit 1
  fi
fi
work="$(mktemp -d "${TMPDIR:-/tmp}/LightLoom.XXXXXXXX")"
bundle="$work/LightLoom.app"
contents="$bundle/Contents"
resources="$contents/Resources"
mkdir -p "$contents/MacOS" "$resources/studio/room"
cp studio/room/Room.swift "$work/main.swift"
swiftc -O -module-cache-path "${SWIFT_MODULECACHE_PATH:-$work/ModuleCache}" studio/room/Views.swift "$work/main.swift" -o "$contents/MacOS/LightLoom"
cp -R src "$resources/"
cp mcp-entry.mjs "$resources/server.mjs"
cp studio/room/{room,providers,launch}.mjs "$resources/studio/room/"
cp studio/room/panel.html "$resources/"
cat > "$contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>local.lightloom.room</string>
<key>CFBundleName</key><string>LightLoom</string>
<key>CFBundleExecutable</key><string>LightLoom</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>6</string>
<key>CFBundleShortVersionString</key><string>1.4.0</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>LSUIElement</key><true/>
</dict></plist>
PLIST
codesign --sign - "$bundle"
codesign --verify --strict "$bundle"
mkdir -p "$(dirname "$target")"
mv -n "$bundle" "$target"
echo "$target"
