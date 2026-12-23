#!/bin/sh
# Every check of the repository. A missing tool or script fails the gate.
#
#   sh scripts/gate.sh           everything
#   sh scripts/gate.sh --quick   the static checks only (the pre-commit hook)
#
# SHIBAC picks the compiler and SHIBAC_FLAGS is passed to every call:
# SHIBAC_FLAGS=--no-daemon sh scripts/gate.sh bypasses a stuck daemon.
#
# Output goes to target/gate.log: a green run prints one line per stage, a
# failing one prints the whole log.
#
# The body runs in a child `sh` (SHIBATERM_GATE_INNER=1) rather than a subshell:
# `set -e` is ignored inside a subshell that is part of an `||` list, so a
# failing stage would be run past and the gate would report green.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
cd "$here/.."
log=target/gate.log
mkdir -p target
if [ "${SHIBATERM_GATE_INNER:-}" != "1" ]; then
  # Only the flag selects a quick run, never an inherited variable.
  SHIBATERM_GATE_QUICK=0
  if [ "${1:-}" = --quick ]; then SHIBATERM_GATE_QUICK=1; fi
  export SHIBATERM_GATE_QUICK
  status=0
  SHIBATERM_GATE_INNER=1 sh "$here/$(basename "$0")" >"$log" 2>&1 || status=$?
  if [ "$status" -ne 0 ]; then
    cat "$log"
    exit "$status"
  fi
  grep -E '^(warnings|idioms): 0$|^(test_scripts|vector_consumers|layering|commands): ok|^test result: |^conformance: ' "$log" || true
  mode=; [ "$SHIBATERM_GATE_QUICK" != 1 ] || mode=" (quick: no tests or build)"
  echo "gate: ok$mode (full log: $log)"
  exit 0
fi
shibac=${SHIBAC:-shibac}
flags=${SHIBAC_FLAGS:-}
# Test what ships: the hardened bundle cannot load Homebrew dylibs.
export SHIBA_STATIC_C="${SHIBA_STATIC_C:-openssl}"
"$shibac" $flags check --tests --locked
sh scripts/warnings.sh                    # zero warnings
sh scripts/idioms.sh                      # zero non-canonical spellings
sh scripts/test_scripts.sh                # the scripts honour SHIBAC and SHIBAC_FLAGS
python3 scripts/vector_consumers.py       # every file in tests/vectors/ is read by a test
python3 scripts/layering.py               # no lower-layer module imports a higher one
python3 conformance/ipc/check_commands.py # router, front end and contract agree
node scripts/gen-gui-commands.mjs --check
# Hard numbers live only in src/base/limits.shiba.
limits_hits=$(grep -rnE '\bconst[[:space:]]+(MAX_[A-Z0-9_]+|[A-Z0-9_]*_BYTES|[A-Z0-9_]*_MS)\b' src --include='*.shiba' | grep -vE '^src/base/limits(_tests)?\.shiba:' || true)
if [ -n "$limits_hits" ]; then
  echo "gate: hard-number consts outside src/base/limits.shiba:" >&2
  echo "$limits_hits" >&2
  exit 1
fi
"$shibac" $flags fmt --check
if [ "${SHIBATERM_GATE_QUICK:-0}" = 1 ]; then exit 0; fi
out=$("$shibac" $flags test 2>&1) || { echo "$out"; exit 1; }
echo "$out"
# Proves the test run was not filtered to nothing.
echo "$out" | grep -q "version_matches_the_manifest ... ok" || { echo "gate: the version test did not run" >&2; exit 1; }
"$shibac" $flags build --release
version=$(sed -n 's/^version = "\(.*\)"/\1/p' shiba.toml | head -1)
for bin in shibaterm shibaterm-cli; do
  [ "$(./target/shiba/release/$bin --version)" = "shibaterm $version" ] || { echo "gate: $bin --version mismatch" >&2; exit 1; }
done
sh scripts/budgets.sh
( cd webview && "$shibac" $flags test --locked && "$shibac" $flags build --release )
# The front end needs the Node major that @types/node describes (see .nvmrc).
want=$(cut -d. -f1 .nvmrc | tr -d v)
have=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo none)
[ "$have" = "$want" ] || { echo "gate: the front end needs Node $want, found $have" >&2; exit 1; }
( cd gui && npm ci --engine-strict && npm run lint && npm run typecheck && npm run build && npm test )
python3 conformance/ipc/replay.py
sh e2e/browser/run.sh
sh e2e/dev-server/run.sh
python3 conformance/run.py
# The bundle script proves itself against stub assets.
if [ "$(uname)" = Darwin ]; then sh scripts/bundle-macos.sh --self-test; fi
