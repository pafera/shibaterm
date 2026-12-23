#!/bin/sh
# Build, bundle, and install ShibaTerm.app into /Applications.
#
#   sh scripts/install-macos.sh
#
# SHIBAC / SHIBAC_FLAGS are honoured on every build.
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT"
shibac=${SHIBAC:-shibac}
flags=${SHIBAC_FLAGS:-}
# Hardened runtime + ad-hoc signing refuses non-system dylibs: link OpenSSL statically.
SHIBA_STATIC_C=${SHIBA_STATIC_C:-openssl}; export SHIBA_STATIC_C

APP_NAME=ShibaTerm
APP_PATH="/Applications/$APP_NAME.app"
INST_PATH="$ROOT/dist/$APP_NAME.app"

# Signing identity: a real identity pins TCC grants across rebuilds;
# ad-hoc ("-") rehashes every build and wedges camera/mic grants into
# denied-without-prompt — installer resets them below. Override with
# CODESIGN_IDENTITY=...; the default is ad-hoc.
CODESIGN_IDENTITY_EXPLICIT=0
if [ "${CODESIGN_IDENTITY+x}" = "x" ] && [ -n "$CODESIGN_IDENTITY" ] && [ "$CODESIGN_IDENTITY" != "-" ]; then
  CODESIGN_IDENTITY_EXPLICIT=1
fi
CODESIGN_IDENTITY="${CODESIGN_IDENTITY:--}"
# Trusted identity only (-v; a 40-hex hash is accepted): a merely-present
# cert signs but Gatekeeper rejects it. grep without -q,
# redirected: -q exits at the first match, which SIGPIPEs `security`.
hashup=$(printf %s "$CODESIGN_IDENTITY" | tr '[:lower:]' '[:upper:]')
if security find-identity -v -p codesigning 2>/dev/null | grep -F "\"${CODESIGN_IDENTITY}\"" >/dev/null 2>&1; then
  IDENTITY="$CODESIGN_IDENTITY"
elif case "$CODESIGN_IDENTITY" in *[!0-9A-Fa-f]*) false ;; *) [ "${#CODESIGN_IDENTITY}" -eq 40 ] && security find-identity -v -p codesigning 2>/dev/null | grep -F " $hashup " >/dev/null 2>&1 ;; esac; then
  IDENTITY="$CODESIGN_IDENTITY"
else
  # An explicitly named identity that is not trusted refuses.
  if [ "$CODESIGN_IDENTITY_EXPLICIT" = "1" ]; then
    echo "install: CODESIGN_IDENTITY '$CODESIGN_IDENTITY' is not a trusted identity; refusing (unset it or use '-' for ad-hoc)" >&2
    exit 1
  fi
  IDENTITY="-"
  echo "Signing ad-hoc: set CODESIGN_IDENTITY to use a certificate from the keychain." >&2
  echo "Privacy & Security grants will not survive the next rebuild (the reset below re-arms them)." >&2
fi
# --timestamp=none only for ad-hoc (Developer ID needs a secure timestamp).
if [ "$IDENTITY" = "-" ]; then ts_args="--timestamp=none"; else ts_args="--timestamp"; fi

VERSION=$(sed -n 's/^version = "\(.*\)"/\1/p' shiba.toml | head -n 1)
[ -n "$VERSION" ] || { echo "install: no version in shiba.toml" >&2; exit 1; }
case "$VERSION" in *[!A-Za-z0-9._-]*) echo "install: bad version '$VERSION' in shiba.toml (allowed: letters, digits, '.', '_', '-')" >&2; exit 1 ;; esac

PREV_VERSION="none (not installed)"
PREV_ADHOC=0
if [ -f "$APP_PATH/Contents/Info.plist" ]; then
  PREV_VERSION=$(plutil -extract CFBundleShortVersionString raw -o - "$APP_PATH/Contents/Info.plist" 2>/dev/null || echo unknown)
  if codesign -dvvv "$APP_PATH" 2>&1 | grep -q 'flags=.*adhoc'; then
    PREV_ADHOC=1
  fi
fi

echo "Building $APP_NAME $VERSION (currently in /Applications: $PREV_VERSION)..."
"$shibac" $flags build --release
( cd webview && "$shibac" $flags build --release )
[ -d gui/node_modules ] || npm --prefix gui ci --prefer-offline
npm --prefix gui run build

case "$(uname -m)" in
  arm64) triple=aarch64-apple-darwin ;;
  *) triple=x86_64-apple-darwin ;;
esac
stage=$ROOT/dist/shibaterm-$triple
mkdir -p "$stage"
cp target/shiba/release/shibaterm target/shiba/release/shibaterm-cli target/shiba/release/shibaterm-mcp "$stage/"
cp webview/target/shiba/release/shibaterm-webview "$stage/"
chmod +x "$stage"/*

CODESIGN_IDENTITY=$IDENTITY sh scripts/bundle-macos.sh "$triple"
[ -d "$INST_PATH" ] || { echo "install: bundle missing at $INST_PATH" >&2; exit 1; }

echo "Installing $APP_NAME $VERSION to $APP_PATH..."
# Copy and sign beside the target; the old app survives any failure.
DEST=$APP_PATH
APP_PATH=$DEST.new
rm -rf "$APP_PATH"
cp -R "$INST_PATH" "$APP_PATH"

# Re-sign at the destination from the reviewed entitlements file, not by
# reading them back off the .app: the bundle entry point is the launcher
# script, whose readback is empty, so a readback-based re-sign would
# silently drop --entitlements (allow-jit) and crash the WKWebView at
# launch. The launcher script itself cannot carry entitlements
# (codesign embeds none on a text script), so it is not re-signed
# individually — the entitled binaries it execs are. Nested
# binaries first, then the .app — the hardened runtime flag is preserved
# by restating it.
ents="$ROOT/packaging/macos/entitlements.mac.plist"
[ -f "$ents" ] || { echo "install: entitlements missing at $ents" >&2; exit 1; }
for nested in "$APP_PATH"/Contents/MacOS/shibaterm "$APP_PATH"/Contents/MacOS/shibaterm-webview; do
  [ -f "$nested" ] && codesign -f -s "$IDENTITY" $ts_args --options runtime --entitlements "$ents" "$nested"
done
for nested in "$APP_PATH"/Contents/MacOS/shibaterm-cli "$APP_PATH"/Contents/MacOS/shibaterm-mcp; do
  [ -f "$nested" ] && codesign -f -s "$IDENTITY" $ts_args "$nested"
done
codesign -f -s "$IDENTITY" $ts_args --options runtime --entitlements "$ents" "$APP_PATH"
codesign --verify --deep --strict "$APP_PATH"
rm -rf "$DEST.old"
if [ -d "$DEST" ]; then mv "$DEST" "$DEST.old"; fi
mv "$APP_PATH" "$DEST" || { mv "$DEST.old" "$DEST"; exit 1; }
rm -rf "$DEST.old"
APP_PATH=$DEST

INSTALLED_VERSION=$(plutil -extract CFBundleShortVersionString raw -o - "$APP_PATH/Contents/Info.plist" 2>/dev/null || echo unknown)
if [ "$INSTALLED_VERSION" != "$VERSION" ]; then
  echo "install: version mismatch: expected $VERSION, installed $INSTALLED_VERSION" >&2
  exit 1
fi

# Re-arm privacy prompts ad-hoc rebuilds invalidated (see header). Only
# when the hash moved: ad-hoc build, or an ad-hoc predecessor. Nothing
# below is fatal — a failed reset costs one re-grant, not a broken install.
if [ "$IDENTITY" = "-" ] || [ "$PREV_ADHOC" = 1 ]; then
  BUNDLE_ID=$(plutil -extract CFBundleIdentifier raw -o - "$APP_PATH/Contents/Info.plist" 2>/dev/null || true)
  if [ -z "$BUNDLE_ID" ]; then
    echo "install: could not read CFBundleIdentifier — skipped the camera/microphone reset." >&2
    echo "If a tool is later denied without prompting, clear ShibaTerm under System Settings > Privacy & Security." >&2
  else
    for pair in "Microphone:NSMicrophoneUsageDescription" "Camera:NSCameraUsageDescription"; do
      SERVICE=${pair%%:*}
      KEY=${pair#*:}
      if plutil -extract "$KEY" raw -o - "$APP_PATH/Contents/Info.plist" >/dev/null 2>&1; then
        if tccutil reset "$SERVICE" "$BUNDLE_ID" >/dev/null 2>&1; then
          echo "  reset $SERVICE permission — macOS will ask again the next time a tool needs it"
        else
          echo "  no $SERVICE grant to reset (first install, or already cleared)"
        fi
      fi
    done
  fi
else
  echo "  kept the existing camera/microphone grants — the signature is unchanged"
fi

BUILD=$(plutil -extract ShibaTermBuild raw -o - "$APP_PATH/Contents/Info.plist" 2>/dev/null || echo unknown)
echo "Done — $APP_NAME $VERSION (build $BUILD) installed in /Applications (was $PREV_VERSION)"
echo "Quit ShibaTerm and reopen it — a running copy keeps the previous build."
