#!/bin/bash
# Usage: build.sh <signing.p12> <password-file> <opencv.js> <out.apk> [versionCode] [versionName]
# The folder next to opencv.js named lib/ holds the other libraries; lib/NOTICE.txt lists them.
# Needs (Ubuntu): aapt apksigner zipalign dalvik-exchange libandroid-23-java, plus java. opencv.js: @techstark/opencv-js 5.0.0-release.1
set -euo pipefail
KEY=$(realpath "$1"); PASS=$(realpath "$2"); CV=$(realpath "$3"); OUT=$(realpath -m "$4"); VC=${5:-1}; VN=${6:-1.0}
A=$(cd "$(dirname "$0")" && pwd); B=$(mktemp -d); SDK=/usr/lib/android-sdk/platforms/android-23/android.jar; unset _JAVA_OPTIONS || true
mkdir -p "$B/assets" "$B/cls" "$B/dex"; cp -r "$A/www" "$B/assets/www"; mkdir -p "$B/assets/www/lib"; cp -rL "$(dirname "$CV")/lib/." "$B/assets/www/lib/"; cp "$CV" "$B/assets/www/lib/opencv.js"
javac -nowarn -source 8 -target 8 -bootclasspath $SDK -d "$B/cls" "$A"/src/com/recto/app/*.java > "$B/j.txt" 2>&1 || { cat "$B/j.txt"; exit 1; }
dalvik-exchange --dex --min-sdk-version=26 --output="$B/dex/classes.dex" "$B/cls"
aapt package -f -M "$A/AndroidManifest.xml" -S "$A/res" -A "$B/assets" -I $SDK --min-sdk-version 26 --target-sdk-version 34 --version-code "$VC" --version-name "$VN" -F "$B/u.apk"
(cd "$B/dex" && aapt add "$B/u.apk" classes.dex >/dev/null); zipalign -f -p 4 "$B/u.apk" "$B/a.apk"
apksigner sign --ks "$KEY" --ks-type PKCS12 --ks-pass "file:$PASS" --min-sdk-version 26 --out "$OUT" "$B/a.apk"; apksigner verify --verbose --min-sdk-version 26 "$OUT" | head -4; rm -rf "$B"; ls -la "$OUT"
