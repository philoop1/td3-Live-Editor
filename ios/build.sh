#!/bin/bash
# Builds the iPad app without an Xcode project (on a Mac with Xcode):
#   ios/build.sh device     -> ios/build/TD-3-Editor-<version>.ipa   (unsigned: Sideloadly signs it)
#   ios/build.sh simulator  -> ios/build/simulator/TD3Editor.app     (for the self-test)
set -euo pipefail
cd "$(dirname "$0")"
KIND="${1:-device}"
OUT="build/$KIND"
if [ "$KIND" = simulator ]; then SDK=iphonesimulator; TARGET="$(uname -m)-apple-ios15.4-simulator"; APP="$OUT/TD3Editor.app"
else SDK=iphoneos; TARGET=arm64-apple-ios15.4; APP="$OUT/Payload/TD3Editor.app"; fi
PLUG="$APP/PlugIns/TD3Plugin.appex"
rm -rf "$OUT"; mkdir -p "$APP" "$PLUG"

# Ableton Link: a fixed version, headers only
LINK="${LINK:-build/link}"; REV=bdcda7474114b39dea5a371cdc802536dda00d03
if [ ! -f "$LINK/include/ableton/Link.hpp" ]; then
  git init -q "$LINK"; git -C "$LINK" fetch -q --depth 1 https://github.com/Ableton/link.git $REV
  git -C "$LINK" checkout -q FETCH_HEAD; git -C "$LINK" submodule update -q --init --depth 1 modules/asio-standalone
fi
xcrun -sdk $SDK clang++ -std=c++17 -O2 -target "$TARGET" -I"$LINK/include" -I"$LINK/modules/asio-standalone/asio/include" -c link.cpp -o "$OUT/link.o"
xcrun -sdk $SDK clang++ -std=c++17 -O2 -target "$TARGET" -c seq.cpp -o "$OUT/seq.o"

FRAMEWORKS=(-framework UIKit -framework AVFoundation -framework WebKit -framework CoreMIDI -framework JavaScriptCore -framework AudioToolbox -framework CoreAudioKit)
xcrun -sdk $SDK swiftc -swift-version 5 -parse-as-library -O -target "$TARGET" \
  "${FRAMEWORKS[@]}" -import-objc-header app.h App.swift PluginTest.swift "$OUT/link.o" "$OUT/seq.o" -lc++ -o "$APP/TD3Editor" & FIRST=$!
# the AUv3 plug-in: an app extension with the same page
xcrun -sdk $SDK swiftc -swift-version 5 -parse-as-library -O -target "$TARGET" -application-extension -D PLUGIN -module-name TD3Plugin \
  "${FRAMEWORKS[@]}" -import-objc-header app.h App.swift Plugin.swift "$OUT/link.o" "$OUT/seq.o" -lc++ \
  -Xlinker -e -Xlinker _NSExtensionMain -o "$PLUG/TD3Plugin" & SECOND=$!
# both to the end, so that the log has the errors of both
BAD=0; wait $FIRST || BAD=1; wait $SECOND || BAD=1; [ $BAD = 0 ] || exit 1
cp Info.plist "$APP/"; cp Plugin.plist "$PLUG/Info.plist"
for k in CFBundleShortVersionString CFBundleVersion MinimumOSVersion; do
  plutil -replace $k -string "$(plutil -extract $k raw Info.plist)" "$PLUG/Info.plist"
done
for to in "$APP" "$PLUG"; do
  mkdir -p "$to/web/v2"
  cp ../LICENSE bridge.js keeper.js "$to/"
  cp ../web/*.js "$to/web/"
  cp ../web/v2/*.html ../web/v2/*.js ../web/v2/*.svg "$to/web/v2/"
done
icon() { sips -z "$2" "$2" icon.png --out "$APP/$1.png" >/dev/null; }
icon Icon60@2x 120; icon Icon60@3x 180; icon Icon76 76; icon Icon76@2x 152; icon Icon83.5@2x 167

if [ "$KIND" = simulator ]; then
  cp selftest.js "$APP/"
  for p in "$APP" "$PLUG"; do plutil -replace CFBundleSupportedPlatforms -json '["iPhoneSimulator"]' "$p/Info.plist"; done
  plutil -remove UIRequiredDeviceCapabilities "$APP/Info.plist"
  plutil -convert binary1 "$APP/Info.plist" "$PLUG/Info.plist"
  codesign --force --sign - "$PLUG"
  codesign --force --sign - "$APP"
else
  VERSION="$(plutil -extract CFBundleShortVersionString raw "$APP/Info.plist")"
  plutil -convert binary1 "$APP/Info.plist" "$PLUG/Info.plist"
  codesign --force --sign - "$PLUG"
  codesign --force --sign - "$APP"
  (cd "$OUT" && zip -qry "../TD-3-Editor-$VERSION.ipa" Payload)
  ls -l build/*.ipa
fi
