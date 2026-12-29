#!/bin/bash
set -euo pipefail

if [[ $# -ne 2 || ! "$1" =~ ^[A-Z0-9]{10}$ || ! "$2" =~ ^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$ ]]; then
    echo "Usage: $0 APPLE_TEAM_ID BUNDLE_IDENTIFIER" >&2
    exit 2
fi

if [[ "$(uname -s)" != Darwin ]] || ! command -v xcodebuild >/dev/null; then
    echo "Exporting an IPA requires macOS and Xcode." >&2
    exit 1
fi

team_id=$1
bundle_identifier=$2
project_dir="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$project_dir/build"
build_dir="$(mktemp -d "$project_dir/build/export.XXXXXX")"
options_file="$build_dir/ExportOptions.plist"

cat > "$options_file" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>debugging</string>
  <key>signingStyle</key><string>automatic</string>
  <key>teamID</key><string>${team_id}</string>
</dict>
</plist>
PLIST

xcodebuild archive \
    -project "$project_dir/GeoBODACC.xcodeproj" -scheme GeoBODACC \
    -destination 'generic/platform=iOS' -archivePath "$build_dir/GeoBODACC.xcarchive" \
    "DEVELOPMENT_TEAM=$team_id" "PRODUCT_BUNDLE_IDENTIFIER=$bundle_identifier"

xcodebuild -exportArchive \
    -archivePath "$build_dir/GeoBODACC.xcarchive" \
    -exportPath "$build_dir/ipa" -exportOptionsPlist "$options_file"

ipa="$build_dir/ipa/GeoBODACC.ipa"
test -s "$ipa"
printf '\n%s\n' "$ipa"
