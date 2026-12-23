#!/bin/sh
# Run the Playwright tests against the real binary.
#
# Lifecycle (no Playwright webServer): build gui/dist + the release binary
# when missing, seed a temp data dir from tests/data/db/sessions.db, boot
# the binary with a temp HOME + SHIBATERM_DATA_DIR, read the `GUI at <url>`
# stdout line, hand the origin (E2E_GUI_URL) and the full token-fragment
# URL (E2E_GUI_PAGE_URL) to Playwright, then TERM the binary (exit 0 path)
# and propagate Playwright's exit code.
#
# The token in E2E_GUI_PAGE_URL is a one-boot loopback secret: the spec's
# first navigation consumes it into sessionStorage (shim behaviour), and
# this script never prints it.
#
# KEEP_TMP=1 preserves the temp dir (binary stdout/stderr logs) on exit,
# for diagnosing a red run. Playwright output stays in
# e2e/browser/test-results (gitignored).
set -eu

HARNESS_DIR=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HARNESS_DIR/../.." && pwd)
cd "$ROOT"

# The front end needs the Node major that @types/node describes (see .nvmrc).
want=$(cut -d. -f1 .nvmrc | tr -d v)
have=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo none)
[ "$have" = "$want" ] || { echo "e2e: needs Node $want, found $have" >&2; exit 1; }

BINARY=${SHIBATERM_BIN:-"$ROOT/target/shiba/release/shibaterm"}
DIST="$ROOT/gui/dist"

# Always rebuild the bundle: a stale gui/dist from an older checkout
# would make the harness test whatever was built last, not this tree.
# (Install only when node_modules is missing; `npm run build` is the
# typecheck-plus-bundle step and is incremental at the vite end.)
if [ ! -x "$ROOT/gui/node_modules/.bin/tsc" ]; then
  echo "e2e: gui deps missing; installing" >&2
  CI=true npm --prefix gui ci --engine-strict
fi
echo "e2e: building gui/dist (npm --prefix gui run build)" >&2
npm --prefix gui run build

# Always run the release build (incremental: cheap when unchanged), so a
# stale binary can never masquerade as this tree either.
SHIBAC=${SHIBAC:-shibac}
if ! command -v "$SHIBAC" >/dev/null 2>&1; then
  echo "e2e: shibac not found (set SHIBAC)" >&2; exit 1
fi
echo "e2e: building release binary ($SHIBAC build --release)" >&2
"$SHIBAC" build --release
[ -x "$BINARY" ] || { echo "e2e: no executable binary at $BINARY" >&2; exit 1; }

if [ ! -x "$ROOT/gui/node_modules/.bin/playwright" ]; then
  echo "e2e: playwright missing; installing gui deps" >&2
  CI=true npm --prefix gui ci --engine-strict
fi

# @playwright/test resolves from the spec file upward; the harness sits at
# repo-root e2e/, outside gui/'s node_modules reach. Bridge with a symlink
# (removed on exit) instead of a second install.
LINK="$HARNESS_DIR/node_modules"
LINK_CREATED=0
if [ ! -e "$LINK" ]; then
  ln -s ../../gui/node_modules "$LINK"
  LINK_CREATED=1
fi

TMP=$(mktemp -d "${TMPDIR:-/tmp}/shibaterm-e2e.XXXXXX")
mkdir -p "$TMP/home" "$TMP/data"
case "$TMP" in
  "$HOME"|"$HOME"/*) echo "e2e: refusing temp dir inside real HOME" >&2; exit 1 ;;
esac
if [ -f "$ROOT/tests/data/db/sessions.db" ]; then
  cp "$ROOT/tests/data/db/sessions.db" "$TMP/data/sessions.db"
fi

PID=""
cleanup() {
  if [ -n "$PID" ]; then
    kill -TERM "$PID" 2>/dev/null || true
    wait "$PID" 2>/dev/null || true
    PID=""
  fi
  if [ "$LINK_CREATED" = "1" ]; then
    rm -f "$LINK"
  fi
  if [ "${KEEP_TMP:-}" = "1" ]; then
    echo "e2e: KEEP_TMP=1, temp dir preserved at $TMP" >&2
  else
    rm -rf "$TMP"
  fi
}
trap cleanup EXIT INT TERM

HOME="$TMP/home" \
SHIBATERM_DATA_DIR="$TMP/data" \
SHIBATERM_GUI_DIST="$DIST" \
TZ=UTC LANG=C \
  "$BINARY" >"$TMP/stdout.txt" 2>"$TMP/stderr.txt" &
PID=$!

# Wait for the `GUI at <url>` line (printed after signal handlers install,
# so a TERM from now on takes the drain-and-exit-0 path). ~30s budget.
PAGE_URL=""
i=0
while [ $i -lt 150 ]; do
  if ! kill -0 "$PID" 2>/dev/null; then
    echo "e2e: binary exited before printing GUI at; stderr:" >&2
    cat "$TMP/stderr.txt" >&2 || true
    exit 1
  fi
  PAGE_URL=$(sed -n 's/^GUI at //p' "$TMP/stdout.txt" | head -n 1 | tr -d '\r')
  [ -n "$PAGE_URL" ] && break
  i=$((i + 1))
  sleep 0.2
done
[ -n "$PAGE_URL" ] || { echo "e2e: no GUI at line within 30s; stderr:" >&2; cat "$TMP/stderr.txt" >&2 || true; exit 1; }

# The boot line has no token: the launch token rides the per-pid
# owner-only file in the data dir. Read it (never printed) and rebuild the
# token-fragment page URL Playwright navigates to.
TOKEN=""
i=0
while [ $i -lt 50 ]; do
  if [ -f "$TMP/data/gui-token-$PID.txt" ]; then
    TOKEN=$(tr -d ' \r\n' < "$TMP/data/gui-token-$PID.txt")
    [ -n "$TOKEN" ] && break
  fi
  i=$((i + 1))
  sleep 0.2
done
[ -n "$TOKEN" ] || { echo "e2e: no token file for pid $PID within 10s" >&2; exit 1; }
PAGE_URL=$(printf %s "$PAGE_URL" | sed "s|#|#token=$TOKEN\&|")

E2E_GUI_PAGE_URL=$PAGE_URL
E2E_GUI_URL=$(printf %s "$PAGE_URL" | cut -d'#' -f1)
export E2E_GUI_URL E2E_GUI_PAGE_URL

set +e
"$ROOT/gui/node_modules/.bin/playwright" test -c "$HARNESS_DIR/playwright.config.ts"
STATUS=$?
set -e

echo "e2e: playwright exit $STATUS" >&2
exit "$STATUS"
