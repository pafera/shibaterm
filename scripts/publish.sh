#!/bin/sh
# Build, verify, sign, and package ShibaTerm for distribution.
#
#   sh scripts/publish.sh
#
# Output:
#   release/ShibaTerm-<version>-macos-arm64/
#       README.md  (from release/README.template.md, __VERSION__/__PUBKEY__ substituted)
#       ShibaTerm-<version>-aarch64-apple-darwin.dmg  (ad-hoc signed by default)
#       SHA256SUMS (+ .minisig when the committed public key is present)
#   release/ShibaTerm-<version>-macos-arm64.zip
#   release/shibaterm.dmg (+ .sha256, version-less stable copy)
#
# Notarisation runs when APPLE_NOTARY_PROFILE is set, and refuses an ad-hoc
# bundle. Signing is required when release/shibaterm-release.pub is in the
# repo: a release with no minisign signature is then a promise the package does
# not keep.
#
# SHIBAC / SHIBAC_FLAGS are honoured on every build.
set -eu
cd "$(dirname "$0")/.."
ROOT=$(pwd)
shibac=${SHIBAC:-shibac}
flags=${SHIBAC_FLAGS:-}
# Hardened runtime + ad-hoc signing refuses non-system dylibs: link OpenSSL statically.
SHIBA_STATIC_C=${SHIBA_STATIC_C:-openssl}; export SHIBA_STATIC_C

HOST_ARCH=$(uname -m)
if [ "$HOST_ARCH" != "arm64" ]; then
  echo "error: publish.sh must run on Apple Silicon (host arch is $HOST_ARCH)" >&2
  exit 1
fi
[ "$(uname -s)" = Darwin ] || { echo "error: publish.sh is macOS-only" >&2; exit 1; }

VERSION=$(sed -n 's/^version = "\(.*\)"/\1/p' shiba.toml | head -n 1)
[ -n "$VERSION" ] || { echo "error: no version in shiba.toml" >&2; exit 1; }
case "$VERSION" in *[!A-Za-z0-9._-]*) echo "error: bad version '$VERSION' in shiba.toml (allowed: letters, digits, '.', '_', '-')" >&2; exit 1 ;; esac
PKG_NAME="ShibaTerm-${VERSION}-macos-arm64"
STAGE_DIR="$ROOT/release/$PKG_NAME"
ZIP_PATH="$ROOT/release/$PKG_NAME.zip"
TRIPLE=aarch64-apple-darwin
DMG_NAME="ShibaTerm-$VERSION-$TRIPLE.dmg"

echo "==> ShibaTerm $VERSION (macOS arm64)"

# Signing identity: mirror install-macos.sh up front — an
# unexported/missing identity silently yields an ad-hoc bundle, which
# notarisation (below) then refuses late. APPLE_SIGNING_IDENTITY is
# accepted as an alias for CODESIGN_IDENTITY.
CODESIGN_IDENTITY="${CODESIGN_IDENTITY:-${APPLE_SIGNING_IDENTITY:-}}"
IDENTITY="-"
# Trusted identity only (-v; a 40-hex hash is accepted): a merely-present
# identity signs fine but Gatekeeper/notarisation reject it.
identity_trusted() {
  security find-identity -v -p codesigning 2>/dev/null | grep -F "\"$1\"" >/dev/null 2>&1 && return 0
  case "$1" in *[!0-9A-Fa-f]*) return 1 ;; esac
  [ "${#1}" -eq 40 ] || return 1
  # find-identity prints uppercase hashes; accept lowercase input too
  #.
  hashup=$(printf %s "$1" | tr '[:lower:]' '[:upper:]')
  security find-identity -v -p codesigning 2>/dev/null | grep -F " $hashup " >/dev/null 2>&1
}
if [ -n "$CODESIGN_IDENTITY" ] && [ "$CODESIGN_IDENTITY" != "-" ]; then
  if identity_trusted "$CODESIGN_IDENTITY"; then
    IDENTITY="$CODESIGN_IDENTITY"
  elif [ -n "${APPLE_NOTARY_PROFILE:-}" ]; then
    echo "error: CODESIGN_IDENTITY '$CODESIGN_IDENTITY' is not a trusted signing identity but APPLE_NOTARY_PROFILE is set" >&2
    exit 1
  else
    # An explicitly named identity that is not trusted refuses rather
    # than silently downgrading to ad-hoc.
    echo "error: CODESIGN_IDENTITY '$CODESIGN_IDENTITY' is not a trusted signing identity (security find-identity -v); refusing (unset it or use '-' for ad-hoc)" >&2
    exit 1
  fi
fi

PUBKEY="$ROOT/release/shibaterm-release.pub"
SECKEY="${SHIBATERM_MINISIGN_KEY:-$HOME/.config/shibaterm/minisign.key}"
if [ "$PUBKEY" = "$SECKEY" ]; then
  echo "error: SHIBATERM_MINISIGN_KEY points at the public key ($PUBKEY); refusing" >&2
  exit 1
fi
# NOTE: a legitimate minisign secret key ALSO begins with an
# "untrusted comment:" line, so no content grep can tell pub from sec
#. The probe below (sign + verify) is the real preflight.
# Sign a probe and verify it against the committed pubkey: catches
# garbage lines and pub/sec mismatches up front, before the build
#. A password-protected secret key prompts here instead of
# after the full build.
minisign_keypair_ok() {
  probe_dir=$(mktemp -d) || return 1
  printf 'shibaterm publish keypair probe\n' > "$probe_dir/data"
  if minisign -Sm "$probe_dir/data" -s "$SECKEY" -t "probe" >/dev/null 2>&1 && minisign -Vm "$probe_dir/data" -x "$probe_dir/data.minisig" -p "$PUBKEY" -q >/dev/null 2>&1; then
    rm -rf "$probe_dir"
    return 0
  fi
  rm -rf "$probe_dir"
  return 1
}
SIGNING=0
if [ ! -f "$PUBKEY" ]; then
  echo "==> Release signature: SKIPPED — no public key at release/shibaterm-release.pub" >&2
  echo "    Generate one to sign releases; see docs/releasing.md." >&2
elif ! command -v minisign >/dev/null 2>&1; then
  echo "error: release/shibaterm-release.pub is committed, so this release must be signed," >&2
  echo "       but minisign is not installed (brew install minisign)" >&2
  exit 1
elif [ ! -f "$SECKEY" ]; then
  echo "error: release/shibaterm-release.pub is committed, so this release must be signed," >&2
  echo "       but no secret key was found at $SECKEY" >&2
  echo "       (override the path with SHIBATERM_MINISIGN_KEY)" >&2
  exit 1
elif [ ! -s "$PUBKEY" ] || ! grep -q 'untrusted comment:' "$PUBKEY"; then
  echo "error: public key $PUBKEY is empty or malformed (expected a minisign .pub file)" >&2
  exit 1
elif [ ! -s "$SECKEY" ]; then
  echo "error: secret key $SECKEY is empty" >&2
  exit 1
elif ! minisign_keypair_ok; then
  echo "error: minisign keypair preflight failed: $SECKEY does not sign for $PUBKEY (wrong/mismatched keypair?)" >&2
  exit 1
else
  SIGNING=1
fi

sign_checksums() {
  target=$1
  [ "$SIGNING" = 1 ] || return 0
  echo "==> Signing $(basename "$target")"
  minisign -Sm "$target" -s "$SECKEY" -t "ShibaTerm $VERSION $(basename "$target")" >/dev/null
  minisign -Vm "$target" -p "$PUBKEY" -q
}

echo "==> Cleaning previous release/ output"
rm -rf "$STAGE_DIR" "$ZIP_PATH" "$ROOT/release/shibaterm.dmg.sha256.minisig"

echo "==> Building (shibac + gui + bundle)"
"$shibac" $flags build --release
( cd webview && "$shibac" $flags build --release )
[ -d gui/node_modules ] || npm --prefix gui ci --prefer-offline
npm --prefix gui run build
stage=$ROOT/dist/shibaterm-$TRIPLE
mkdir -p "$stage"
cp target/shiba/release/shibaterm target/shiba/release/shibaterm-cli target/shiba/release/shibaterm-mcp "$stage/"
cp webview/target/shiba/release/shibaterm-webview "$stage/"
chmod +x "$stage"/*
CODESIGN_IDENTITY=$IDENTITY sh scripts/bundle-macos.sh "$TRIPLE"
APP_PATH="$ROOT/dist/ShibaTerm.app"
DMG_PATH="$ROOT/dist/$DMG_NAME"
[ -d "$APP_PATH" ] || { echo "error: expected .app not found at $APP_PATH" >&2; exit 1; }
[ -f "$DMG_PATH" ] || { echo "error: expected DMG not found at $DMG_PATH" >&2; exit 1; }

echo "==> Verifying codesign on .app"
codesign --verify --deep --strict --verbose=2 "$APP_PATH"
SIGN_AUTHORITY=$(codesign -dv "$APP_PATH" 2>&1 | awk -F= '/^Authority=/ {print $2; exit}' || true)
SIGN_SIGID=$(codesign -dv "$APP_PATH" 2>&1 | awk -F= '/^Signature=/ {print $2; exit}' || true)
if [ -z "$SIGN_AUTHORITY" ]; then
  SIGN_AUTHORITY="(ad-hoc)"
fi
echo "    signed by: $SIGN_AUTHORITY${SIGN_SIGID:+ ($SIGN_SIGID)}"

echo "==> Verifying DMG"
hdiutil verify "$DMG_PATH" >/dev/null
echo "    checksum ok"

NOTARY_PROFILE="${APPLE_NOTARY_PROFILE:-}"
if [ -n "$NOTARY_PROFILE" ]; then
  if codesign -dv "$APP_PATH" 2>&1 | grep -q '^Signature=adhoc'; then
    echo "error: APPLE_NOTARY_PROFILE is set but the app is ad-hoc signed." >&2
    echo "       Export a real CODESIGN_IDENTITY before building." >&2
    exit 1
  fi
  echo "==> Notarising (profile $NOTARY_PROFILE)"
  xcrun notarytool submit "$DMG_PATH" --keychain-profile "$NOTARY_PROFILE" --wait
  xcrun stapler staple "$DMG_PATH"
  xcrun stapler validate "$DMG_PATH"
  echo "    stapled"
else
  echo "==> Notarisation: SKIPPED — APPLE_NOTARY_PROFILE not set"
fi

echo "==> Staging $STAGE_DIR"
mkdir -p "$STAGE_DIR"
cp "$DMG_PATH" LICENSE THIRD-PARTY-NOTICES.md "$STAGE_DIR/"

README_SRC="$ROOT/release/README.template.md"
[ -f "$README_SRC" ] || { echo "error: template not found at $README_SRC" >&2; exit 1; }
if [ "$SIGNING" = 1 ]; then
  PUBKEY_LINE=$(tail -n 1 "$PUBKEY")
else
  PUBKEY_LINE="(this build was published without a signing key — there is no signature to check)"
fi
# Substitute both spellings: __VERSION__ (publish) and **VERSION** markup.
# Escape sed replacement metacharacters in VERSION/PUBKEY_LINE first
#: `&` re-expands the match and `|` breaks the expression.
sed_escape() { printf %s "$1" | sed -e 's/[&|\\]/\\&/g'; }
VERSION_ESC=$(sed_escape "$VERSION")
PUBKEY_ESC=$(sed_escape "$PUBKEY_LINE")
sed -e "s/__VERSION__/$VERSION_ESC/g" -e "s/\*\*VERSION\*\*/$VERSION_ESC/g" -e "s|__PUBKEY__|$PUBKEY_ESC|g" "$README_SRC" > "$STAGE_DIR/README.md"
if grep -q '\*\*VERSION\*\*\|__VERSION__\|__PUBKEY__' "$STAGE_DIR/README.md"; then
  echo "error: unsubstituted placeholder left in release README" >&2; exit 1
fi
if [ "$SIGNING" = 1 ] && ! grep -qF "$PUBKEY_LINE" "$STAGE_DIR/README.md"; then
  echo "error: release README does not contain the signed pubkey line" >&2; exit 1
fi

echo "==> Generating SBOMs"
SBOM_NPM="$STAGE_DIR/sbom-npm.cdx.json"
if npm --prefix gui sbom --sbom-format cyclonedx --omit dev > "$SBOM_NPM" 2>/dev/null; then
  echo "    npm:   $SBOM_NPM"
else
  rm -f "$SBOM_NPM"
  echo "    npm:   SKIPPED — 'npm sbom' failed" >&2
fi
# Sizes and hashes of the shiba binaries.
SBOM_BIN="$STAGE_DIR/sbom-shiba-binaries.txt"
(
  cd "$stage"
  for f in shibaterm shibaterm-webview shibaterm-cli shibaterm-mcp; do
    printf '%s  %s bytes  %s\n' "$(shasum -a 256 "$f" | cut -d' ' -f1)" "$(wc -c < "$f" | tr -d ' ')" "$f"
  done
) > "$SBOM_BIN"
echo "    shiba binaries: $SBOM_BIN"

if [ "$SIGNING" = 1 ]; then
  cp "$PUBKEY" "$STAGE_DIR/shibaterm-release.pub"
fi

echo "==> Checksumming $PKG_NAME"
(cd "$STAGE_DIR" && find . -type f ! -name 'SHA256SUMS*' -print0 |
  sort -z | xargs -0 shasum -a 256 > SHA256SUMS)
sign_checksums "$STAGE_DIR/SHA256SUMS"

echo "==> Zipping $ZIP_PATH"
(cd "$ROOT/release" && zip -rqX "$PKG_NAME.zip" "$PKG_NAME")

STABLE_DMG="$ROOT/release/shibaterm.dmg"
echo "==> Publishing stable-name copy $STABLE_DMG"
cp "$DMG_PATH" "$STABLE_DMG"
hdiutil verify "$STABLE_DMG" >/dev/null
shasum -a 256 "$STABLE_DMG" | awk '{print $1}' > "$STABLE_DMG.sha256"
sign_checksums "$STABLE_DMG.sha256"

DMG_SIZE=$(du -h "$STAGE_DIR/$DMG_NAME" | cut -f1)
ZIP_SIZE=$(du -h "$ZIP_PATH" | cut -f1)
STABLE_SIZE=$(du -h "$STABLE_DMG" | cut -f1)
STABLE_SHA=$(cat "$STABLE_DMG.sha256")

echo
echo "Done."
echo "  app:     $APP_PATH"
echo "  dmg:     $STAGE_DIR/$DMG_NAME  ($DMG_SIZE)"
echo "  zip:     $ZIP_PATH  ($ZIP_SIZE)"
echo "  stable:  $STABLE_DMG  ($STABLE_SIZE)"
echo "  sha256:  $STABLE_SHA"
echo "  sign:    $SIGN_AUTHORITY"
if [ "$SIGNING" = 1 ]; then
  echo "  minisig: $STABLE_DMG.sha256.minisig (verified against release/shibaterm-release.pub)"
else
  echo "  minisig: NONE — checksums are unsigned, so this build detects corruption but not substitution"
fi
