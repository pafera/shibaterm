#!/bin/sh
# Assemble ShibaTerm.app + .dmg from the release staging.
#
#   sh scripts/bundle-macos.sh [<triple>] [--target <triple>]
#   sh scripts/bundle-macos.sh --self-test
#
# Layout: the launcher
# exports SHIBATERM_GUI_DIST pointing at Resources/gui-dist (the first
# lookup in src/host/static_files.shiba:locate), the native helper sits
# beside the main binary (MacOS/shibaterm-webview, helper::find's first
# probe), cli/mcp ride along in MacOS/ for PATH convenience. gui-dist must
# NOT live under MacOS/: codesign treats everything there as nested code
# and refuses unsigned web assets; under Resources/ they are sealed
# resources instead. The usage-description strings and entitlements are
# merged from packaging/macos/. Signed inside-out
# (each Mach-O binary with the entitlements, then the .app with the
# hardened runtime, never --deep), verified strict, packed into a UDZO
# dmg with an /Applications symlink beside the app. The launcher is a
# shell script: it cannot carry entitlements (codesign accepts
# --entitlements on it but embeds none), so it is NOT signed individually
# — the entitled `shibaterm` binary it execs and the sealed .app
# signature are what macOS enforces.
#
# The bundle consumes dist/shibaterm-<triple>/ staging (scripts/publish.sh
# or install-macos.sh build it) and never invokes shibac; SHIBAC /
# SHIBAC_FLAGS are accepted (and unused) so callers can pass them
# uniformly. CODESIGN_IDENTITY picks the signing identity (default
# ad-hoc "-"); the hardened runtime is always requested (WKWebView needs
# allow-jit under it).
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)

# --stub-assets is passed only by --self-test's child run.
stub_assets=0

die() { echo "bundle: $*" >&2; exit 1; }

host_triple=
if [ "$(uname -s)" = Darwin ]; then
  case "$(uname -m)" in
    arm64) host_triple=aarch64-apple-darwin ;;
    x86_64) host_triple=x86_64-apple-darwin ;;
  esac
fi

usage() {
  echo "usage: sh scripts/bundle-macos.sh [<triple>] [--target <triple>] [--self-test]"
  echo "  no triple: bundle the host triple (${host_triple:-unknown})"
  echo "  needs dist/shibaterm-<triple>/ staging (see scripts/publish.sh)"
  echo "  SHIBAC / SHIBAC_FLAGS accepted but unused (consumes staging)"
}

triple=
self_test=0
set_triple() {
  case $1 in
    ''|*[!A-Za-z0-9._-]*|*..*) die "bad triple: '$1'" ;;
  esac
  if [ -n "$triple" ] && [ "$triple" != "$1" ]; then
    die "conflicting triples: '$triple' and '$1'"
  fi
  triple=$1
}

while [ $# -gt 0 ]; do
  case $1 in
    --self-test) self_test=1; shift ;;
    --stub-assets) stub_assets=1; shift ;;
    --target)
      [ $# -ge 2 ] || die "--target needs a triple"
      set_triple "$2"; shift 2 ;;
    --target=*) set_triple "${1#--target=}"; shift ;;
    -h|--help) usage; exit 0 ;;
    -*) die "unknown option: $1" ;;
    *) set_triple "$1"; shift ;;
  esac
done

if [ "$stub_assets" = 1 ] && [ -e "$ROOT/.git" ]; then
  die "--stub-assets is for --self-test's temp copy only; refusing to stub a real bundle"
fi
[ -n "$triple" ] || triple=$host_triple
[ -n "$triple" ] || die "cannot determine the host triple; pass one explicitly"
IDENTITY=${CODESIGN_IDENTITY:--}

run_self_test() {
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  mkdir -p "$tmp/scripts" "$tmp/packaging/macos" "$tmp/gui/dist" "$tmp/dist/shibaterm-$triple"
  cp "$ROOT/scripts/bundle-macos.sh" "$tmp/scripts/bundle-macos.sh"
  cp "$ROOT/shiba.toml" "$tmp/shiba.toml"
  cp "$ROOT/packaging/macos/Info.plist" "$ROOT/packaging/macos/entitlements.mac.plist" "$ROOT/packaging/macos/icon.icns" "$tmp/packaging/macos/"
  printf '%s\n' '<!doctype html><title>stub</title>' >"$tmp/gui/dist/index.html"
  for bin in shibaterm shibaterm-webview shibaterm-cli shibaterm-mcp; do
    printf '%s\n' '#!/bin/sh' "echo stub $bin" >"$tmp/dist/shibaterm-$triple/$bin"
    chmod +x "$tmp/dist/shibaterm-$triple/$bin"
  done

  # Real-Mach-O signing probe: prove the non-stub codesign path
  # attaches the hardened runtime flag (asserted in the child run's env).
  mkdir -p "$tmp/probe"
  cp /usr/bin/true "$tmp/probe/probe"
  codesign --force --sign - --timestamp=none --options runtime \
    --entitlements "$ROOT/packaging/macos/entitlements.mac.plist" "$tmp/probe/probe" >/dev/null 2>&1 \
    || die "self-test: Mach-O signing probe failed"
  codesign -dvvv "$tmp/probe/probe" 2>&1 | grep -q 'flags=.*runtime' \
    || die "self-test: signing probe lost the runtime flag"
  codesign -d --entitlements :- "$tmp/probe/probe" 2>/dev/null | grep -q 'allow-jit' \
    || die "self-test: signing probe lost its entitlements"
  if ! sh "$tmp/scripts/bundle-macos.sh" --stub-assets "$triple" >"$tmp/run.log" 2>&1; then
    cat "$tmp/run.log" >&2
    die "self-test: child run failed"
  fi

  app=$tmp/dist/ShibaTerm.app
  for want in Contents/Info.plist Contents/MacOS/shibaterm Contents/MacOS/shibaterm-webview Contents/MacOS/shibaterm-cli Contents/MacOS/shibaterm-mcp Contents/Resources/gui-dist/index.html Contents/Resources/icon.icns; do
    [ -f "$app/$want" ] || die "self-test: bundle missing $want"
  done
  [ -x "$app/Contents/MacOS/ShibaTermLauncher" ] || die "self-test: launcher is not executable"
  grep -qF 'SHIBATERM_GUI_DIST="$(dirname "$0")/../Resources/gui-dist" exec' "$app/Contents/MacOS/ShibaTermLauncher" \
    || die "self-test: launcher does not set SHIBATERM_GUI_DIST and exec shibaterm"
  plutil -lint "$app/Contents/Info.plist" >/dev/null \
    || die "self-test: Info.plist fails plutil -lint"
  ver=$(sed -n 's/^version = "\(.*\)"/\1/p' "$ROOT/shiba.toml" | head -n 1)
  for want in 'com.pafera.shibaterm' 'ShibaTerm hosts terminal sessions' "$ver" '11.0'; do
    grep -qF "$want" "$app/Contents/Info.plist" || die "self-test: Info.plist missing '$want'"
  done
  [ -n "$(plutil -extract ShibaTermBuild raw -o - "$app/Contents/Info.plist" 2>/dev/null)" ] \
    || die "self-test: Info.plist has no ShibaTermBuild"
  grep -q "bundle: codesign skipped (--stub-assets" "$tmp/run.log" || die "self-test: codesign stub-skip was not announced"
  grep -q "bundle: npm build skipped (--stub-assets" "$tmp/run.log" || die "self-test: npm-build stub-skip was not announced"
  dmg=$tmp/dist/ShibaTerm-$ver-$triple.dmg
  [ -f "$dmg" ] || die "self-test: dmg missing for $ver/$triple"
  hdiutil verify "$dmg" >/dev/null || die "self-test: dmg fails hdiutil verify"
  dmgmnt=$(mktemp -d)
  diskutil image attach --mountOptions nobrowse --readOnly --mountPoint "$dmgmnt" "$dmg" >/dev/null \
    || die "self-test: dmg does not attach"
  if [ ! -d "$dmgmnt/ShibaTerm.app" ]; then
    hdiutil detach "$dmgmnt" >/dev/null 2>&1 || true
    die "self-test: dmg does not contain ShibaTerm.app"
  fi
  hdiutil detach "$dmgmnt" >/dev/null 2>&1 || true
  rmdir "$dmgmnt" 2>/dev/null || true

  # Real-signing run: the stub run never exercises the actual
  # codesign block. Stage real Mach-O bins (/usr/bin/true copies) in a
  # second tree and run WITHOUT --stub-assets, then assert the block's
  # behaviour: runtime flag + entitlements on the app binaries, the .app
  # itself sealed, and exit 0.
  real=$tmp/real
  mkdir -p "$real/scripts" "$real/packaging/macos" "$real/gui/dist" "$real/dist/shibaterm-$triple"
  cp "$ROOT/scripts/bundle-macos.sh" "$real/scripts/bundle-macos.sh"
  cp "$ROOT/shiba.toml" "$real/shiba.toml"
  cp "$ROOT/packaging/macos/Info.plist" "$ROOT/packaging/macos/entitlements.mac.plist" "$ROOT/packaging/macos/icon.icns" "$real/packaging/macos/"
  printf '%s\n' '<!doctype html><title>stub</title>' >"$real/gui/dist/index.html"
  for bin in shibaterm shibaterm-webview shibaterm-cli shibaterm-mcp; do
    cp /usr/bin/true "$real/dist/shibaterm-$triple/$bin"
    chmod +x "$real/dist/shibaterm-$triple/$bin"
  done
  if ! ( cd "$real" && CODESIGN_IDENTITY=- sh scripts/bundle-macos.sh "$triple" >"$tmp/real.log" 2>&1 ); then
    cat "$tmp/real.log" >&2
    die "self-test: real-signing run failed"
  fi
  grep -q "bundle: codesign ok (identity -)" "$tmp/real.log" \
    || die "self-test: real-signing run did not announce codesign ok"
  realapp=$real/dist/ShibaTerm.app
  codesign -dvvv "$realapp/Contents/MacOS/shibaterm" 2>&1 | grep -q 'flags=.*runtime' \
    || die "self-test: real run lost the runtime flag on shibaterm"
  codesign -d --entitlements :- "$realapp/Contents/MacOS/shibaterm" 2>/dev/null | grep -q 'allow-jit' \
    || die "self-test: real run lost entitlements on shibaterm"
  codesign --verify --deep --strict "$realapp" >/dev/null 2>&1 \
    || die "self-test: real run's .app fails codesign verify"
  # Trusted-identity branch: when a trusted identity exists,
  # re-run for real so the --timestamp (non-ad-hoc) path is exercised;
  # the ad-hoc run above never touches it.
  trusted_id=$(security find-identity -v -p codesigning 2>/dev/null | awk -F'"' 'NF > 1 { print $2; exit }')
  if [ -n "$trusted_id" ]; then
    if ! ( cd "$real" && CODESIGN_IDENTITY="$trusted_id" sh scripts/bundle-macos.sh "$triple" >"$tmp/real-trusted.log" 2>&1 ); then
      cat "$tmp/real-trusted.log" >&2
      die "self-test: trusted-identity run failed"
    fi
    codesign -dvvv "$realapp/Contents/MacOS/shibaterm" 2>&1 | grep -q '^Timestamp=' \
      || die "self-test: trusted run lost the secure timestamp"
    echo "bundle: self-test: trusted-identity timestamp branch exercised"
  else
    echo "bundle: self-test: no trusted identity in keychain; timestamp branch skipped"
  fi
  # A signed binary that fails to run must fail the bundle.
  cp /usr/bin/false "$real/dist/shibaterm-$triple/shibaterm"
  if ( cd "$real" && CODESIGN_IDENTITY=- sh scripts/bundle-macos.sh "$triple" >"$tmp/dead.log" 2>&1 ); then
    die "self-test: an unlaunchable binary was bundled"
  fi
  grep -q "signed shibaterm does not launch" "$tmp/dead.log" || die "self-test: launch probe did not run"
  echo "bundle: self-test ok"
}

if [ "$self_test" = 1 ]; then
  run_self_test
  exit 0
fi

ver=$(sed -n 's/^version = "\(.*\)"/\1/p' "$ROOT/shiba.toml" | head -n 1)
[ -n "$ver" ] || die "no version in shiba.toml"
case "$ver" in *[!A-Za-z0-9._-]*) die "bad version '$ver' in shiba.toml (allowed: letters, digits, '.', '_', '-')" ;; esac
# A named identity must be a TRUSTED signing identity (-v), not merely
# present: an untrusted/dev cert signs but Gatekeeper rejects it. A
# 40-hex hash is accepted as the hash form.
if [ "$IDENTITY" != "-" ]; then
  if security find-identity -v -p codesigning 2>/dev/null | grep -F "\"$IDENTITY\"" >/dev/null 2>&1; then
    :
  else
    case "$IDENTITY" in *[!0-9A-Fa-f]*) die "CODESIGN_IDENTITY '$IDENTITY' is not a trusted signing identity (security find-identity -v)" ;; esac
    [ "${#IDENTITY}" -eq 40 ] || die "CODESIGN_IDENTITY '$IDENTITY' is not a trusted signing identity (security find-identity -v)"
    hashup=$(printf %s "$IDENTITY" | tr '[:lower:]' '[:upper:]')
    security find-identity -v -p codesigning 2>/dev/null | grep -F " $hashup " >/dev/null 2>&1 \
      || die "CODESIGN_IDENTITY '$IDENTITY' is not a trusted signing identity (security find-identity -v)"
  fi
fi
# --timestamp=none only for ad-hoc: Developer ID signatures need a secure
# timestamp, or notarisation/Gatekeeper rejects them.
if [ "$IDENTITY" = "-" ]; then ts_args="--timestamp=none"; else ts_args="--timestamp"; fi

stage=$ROOT/dist/shibaterm-$triple
for bin in shibaterm shibaterm-webview shibaterm-cli shibaterm-mcp; do
  [ -x "$stage/$bin" ] || die "no release staging at $stage/$bin; build first (scripts/install-macos.sh or scripts/publish.sh)"
done
if [ "$stub_assets" != 1 ]; then
  # Hardened runtime library validation refuses non-system dylibs at launch.
  for bin in shibaterm shibaterm-webview shibaterm-cli shibaterm-mcp; do
    bad=$(otool -L "$stage/$bin" | tail -n +2 | awk '{print $1}' | grep -v -E '^(/usr/lib/|/System/)' || true)
    [ -z "$bad" ] || die "$bin links non-system dylibs (rebuild with SHIBA_STATIC_C=openssl): $bad"
  done
fi
[ -f "$ROOT/packaging/macos/icon.icns" ] || die "no icon at packaging/macos/icon.icns"
[ -f "$ROOT/packaging/macos/Info.plist" ] || die "no usage strings at packaging/macos/Info.plist"
[ -f "$ROOT/packaging/macos/entitlements.mac.plist" ] || die "no entitlements at packaging/macos/entitlements.mac.plist"

if [ "$stub_assets" != 1 ]; then
  needs_build=0
  if [ ! -f "$ROOT/gui/dist/index.html" ]; then
    needs_build=1
  elif [ -n "$(find "$ROOT/gui/src" "$ROOT/gui/shared" "$ROOT/gui/index.html" \
        "$ROOT/gui/package.json" "$ROOT/gui/package-lock.json" \
        "$ROOT/gui/vite.config.ts" "$ROOT/gui/tsconfig.json" \
        -newer "$ROOT/gui/dist/index.html" -print -quit 2>/dev/null)" ]; then
    needs_build=1
  fi
  if [ "$needs_build" = 1 ]; then
    [ -d "$ROOT/gui/node_modules" ] || npm --prefix "$ROOT/gui" ci --prefer-offline
    npm --prefix "$ROOT/gui" run build
  fi
else
  echo "bundle: npm build skipped (--stub-assets: stub gui/dist)"
fi
[ -f "$ROOT/gui/dist/index.html" ] || die "no gui/dist/index.html; run: npm --prefix gui run build"

app=$ROOT/dist/ShibaTerm.app
rm -rf "$app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
for bin in shibaterm shibaterm-webview shibaterm-cli shibaterm-mcp; do
  cp "$stage/$bin" "$app/Contents/MacOS/$bin"
  chmod +x "$app/Contents/MacOS/$bin"
done
cp -R "$ROOT/gui/dist" "$app/Contents/Resources/gui-dist"
cp "$ROOT/packaging/macos/icon.icns" "$app/Contents/Resources/icon.icns"
cat >"$app/Contents/MacOS/ShibaTermLauncher" <<'EOS'
#!/bin/sh
SHIBATERM_GUI_DIST="$(dirname "$0")/../Resources/gui-dist" exec "$(dirname "$0")/shibaterm" "$@"
EOS
chmod +x "$app/Contents/MacOS/ShibaTermLauncher"

# Info.plist: bundle keys here, usage-description strings merged from the
# reviewed packaging fragment (a key present here without its string is a
# launch-time crash, per entitlements.mac.plist).
cat >"$app/Contents/Info.plist" <<EOS
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>CFBundleName</key>
	<string>ShibaTerm</string>
	<key>CFBundleDisplayName</key>
	<string>ShibaTerm</string>
	<key>CFBundleIdentifier</key>
	<string>com.pafera.shibaterm</string>
	<key>CFBundleExecutable</key>
	<string>ShibaTermLauncher</string>
	<key>CFBundleIconFile</key>
	<string>icon</string>
	<key>CFBundlePackageType</key>
	<string>APPL</string>
	<key>CFBundleShortVersionString</key>
	<string>$ver</string>
	<key>CFBundleVersion</key>
	<string>$ver</string>
	<key>LSMinimumSystemVersion</key>
	<string>11.0</string>
	<key>NSHighResolutionCapable</key>
	<true/>
</dict>
</plist>
EOS
# Two builds of one version are otherwise identical.
build=$(git -C "$ROOT" describe --always --dirty 2>/dev/null || echo unknown)
plutil -insert ShibaTermBuild -string "$build" "$app/Contents/Info.plist" || die "could not record the build id"
for key in NSMicrophoneUsageDescription NSCameraUsageDescription; do
  val=$(plutil -extract "$key" raw -o - "$ROOT/packaging/macos/Info.plist") \
    || die "packaging/macos/Info.plist has no $key (entitlement without its string crashes at launch)"
  plutil -insert "$key" -string "$val" "$app/Contents/Info.plist" \
    || die "could not merge $key into the bundle Info.plist"
done
plutil -lint "$app/Contents/Info.plist" >/dev/null \
  || die "Info.plist fails plutil -lint"

if [ "$stub_assets" = 1 ]; then
  echo "bundle: codesign skipped (--stub-assets: stub binaries are not Mach-O)"
else
  # The two binaries that execute inside the app get the full entitlement
  # set + hardened runtime; cli/mcp are plain CLIs and get neither (the
  # camera/mic strings exist for tools run *inside* panes, attributed to
  # the responsible app, not to these binaries). The launcher script is
  # deliberately NOT signed here: a shell script embeds no entitlements,
  # and the .app signature below seals it.
  ents=$ROOT/packaging/macos/entitlements.mac.plist
  for f in "$app"/Contents/MacOS/shibaterm "$app"/Contents/MacOS/shibaterm-webview; do
    codesign --force --sign "$IDENTITY" $ts_args --options runtime --entitlements "$ents" "$f"
  done
  for f in "$app"/Contents/MacOS/shibaterm-cli "$app"/Contents/MacOS/shibaterm-mcp; do
    codesign --force --sign "$IDENTITY" $ts_args "$f"
  done
  codesign --force --sign "$IDENTITY" $ts_args --options runtime --entitlements "$ents" "$app"
  codesign --verify --deep --strict --verbose=2 "$app"
  # dyld and signature faults show only when the signed binary runs.
  probe=$(mktemp -d); mkdir "$probe/transcripts"
  for bin in shibaterm shibaterm-cli; do
    env HOME="$probe" SHIBATERM_DATA_DIR="$probe" "$app/Contents/MacOS/$bin" --version >/dev/null \
      || die "signed $bin does not launch"
  done
  rm -rf "$probe"
  echo "bundle: codesign ok (identity $IDENTITY)"
fi

# `diskutil image create from <folder>` fails intermittently (error 156): fill a blank image instead.
dmg_stage=$(mktemp -d)
mnt=$dmg_stage/mnt
mkdir "$mnt"
trap 'diskutil eject "$mnt" >/dev/null 2>&1; rm -rf "$dmg_stage"' EXIT
kb=$(du -sk "$app" | cut -f1)
case "$(uname -m)" in arm64) vol=ShibaTerm-aarch64 ;; *) vol=ShibaTerm-$triple ;; esac
diskutil image create blank --size $(( (kb + kb / 2 + 16384) * 1024 )) --fs APFS --volumeName "$vol" "$dmg_stage/rw.dmg"
diskutil image attach --nobrowse --mountPoint "$mnt" "$dmg_stage/rw.dmg" >/dev/null
ditto "$app" "$mnt/ShibaTerm.app"
ln -s /Applications "$mnt/Applications"
diskutil eject "$mnt" >/dev/null
dmg=$ROOT/dist/ShibaTerm-$ver-$triple.dmg
rm -f "$dmg"
diskutil image create from --format UDZO "$dmg_stage/rw.dmg" "$dmg"
hdiutil verify "$dmg" >/dev/null || die "dmg fails hdiutil verify: $dmg"
rm -rf "$dmg_stage"
trap - EXIT

echo "bundle: dist/ShibaTerm.app"
echo "bundle: dist/ShibaTerm-$ver-$triple.dmg"
