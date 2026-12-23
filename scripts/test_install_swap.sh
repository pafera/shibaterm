#!/bin/sh
# A failed re-sign must leave the installed app alone (stubbed, temp /Applications).
set -eu
cd "$(dirname "$0")/.."
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
mkdir -p "$T/scripts" "$T/packaging/macos" "$T/webview/target/shiba/release" "$T/target/shiba/release" \
  "$T/gui/node_modules" "$T/bin" "$T/Applications/ShibaTerm.app/Contents"
echo old >"$T/Applications/ShibaTerm.app/Contents/marker"
sed "s|/Applications/\$APP_NAME.app|$T/Applications/\$APP_NAME.app|" scripts/install-macos.sh >"$T/scripts/install-macos.sh"
grep -qF "APP_PATH=\"$T" "$T/scripts/install-macos.sh" || { echo "test_install_swap: redirect failed" >&2; exit 1; }
cp shiba.toml "$T/"; cp packaging/macos/entitlements.mac.plist "$T/packaging/macos/"
echo 'mkdir -p dist/ShibaTerm.app/Contents/MacOS; : >dist/ShibaTerm.app/Contents/MacOS/shibaterm' >"$T/scripts/bundle-macos.sh"
for f in shibaterm shibaterm-cli shibaterm-mcp; do : >"$T/target/shiba/release/$f"; done
: >"$T/webview/target/shiba/release/shibaterm-webview"
for t in shibac npm tccutil security plutil; do printf '#!/bin/sh\nexit 0\n' >"$T/bin/$t"; done
printf '#!/bin/sh\nexit 1\n' >"$T/bin/codesign"
chmod +x "$T/bin/"*
if PATH=$T/bin:$PATH SHIBAC=shibac CODESIGN_IDENTITY=- sh "$T/scripts/install-macos.sh" >/dev/null 2>&1; then
  echo "test_install_swap: a failing codesign did not fail the install" >&2; exit 1
fi
[ -f "$T/Applications/ShibaTerm.app/Contents/marker" ] || { echo "test_install_swap: the old app was destroyed" >&2; exit 1; }
