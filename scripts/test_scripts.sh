#!/bin/sh
# Every script that runs `shibac` honours `SHIBAC` and `SHIBAC_FLAGS`.
#
#   sh scripts/test_scripts.sh
#
# `SHIBAC_FLAGS=--no-daemon` is the escape hatch, and `SHIBAC` picks the
# binary. Both are checked here against a fake `shibac` that logs the argv it
# was given and prints nothing, so the script's own parsing sees an empty
# result and exits early. gate.sh builds, so it is not run here; `sh -n`
# proves it parses and its argv is read off its source.
set -eu
cd "$(dirname "$0")/.."

fail=0
note() { echo "test_scripts: $*" >&2; fail=1; }

scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
log=$scratch/argv
fake=$scratch/shibac
cat >"$fake" <<'SH'
#!/bin/sh
for a in "$@"; do printf '[%s]' "$a" >>"$SHIBAC_TEST_LOG"; done
printf '\n' >>"$SHIBAC_TEST_LOG"
exit 0
SH
chmod +x "$fake"

# run <script>: the argv the script passed to `shibac`, one line per call.
run() {
  : >"$log"
  flags=
  [ "$1" = - ] || flags=$1
  SHIBAC_TEST_LOG=$log SHIBAC=$fake SHIBAC_FLAGS=$flags sh "$2" >/dev/null 2>&1 || true
  cat "$log"
}

want() { # want <flags|-> <script> <expected argv, bracketed>
  got=$(run "$1" "$2" | head -1)
  if [ "$1" = - ]; then
    exp="$3"
  else
    exp="[$1]$3"
  fi
  [ "$got" = "$exp" ] || note "$2 passed '$got', wanted '$exp'"
}

want - scripts/warnings.sh '[check][--tests]'
want --no-daemon scripts/warnings.sh '[check][--tests]'
want - scripts/idioms.sh '[check][--canonical][--json][--tests]'
want --no-daemon scripts/idioms.sh '[check][--canonical][--json][--tests]'

sh scripts/test_install_identity.sh || note 'install-macos.sh refuses a certificate hash'

sh -n scripts/gate.sh || note 'gate.sh does not parse'
[ -x scripts/hooks/pre-commit ] && grep -qF 'gate.sh" --quick' scripts/hooks/pre-commit || note 'pre-commit hook does not run the quick gate'
for pattern in '"$shibac" $flags check --tests' '"$shibac" $flags fmt --check' 'out=$("$shibac" $flags test' '"$shibac" $flags build --release$'; do
  if [ "$pattern" = '"$shibac" $flags build --release$' ]; then
    grep -qxF '"$shibac" $flags build --release' scripts/gate.sh || note "gate.sh lost '$pattern'"
  else
    grep -qF "$pattern" scripts/gate.sh || note "gate.sh lost '$pattern'"
  fi
done
grep -qF 'SHIBAC_FLAGS=--no-daemon sh scripts/gate.sh bypasses a stuck daemon.' scripts/gate.sh \
  || note 'gate.sh does not document SHIBAC_FLAGS'

if grep -qE '\.local/share/shibaterm|\.config/shibaterm' release/README.template.md; then
  note 'release README names non-macOS data paths'
fi

# budgets.sh measures built binaries and never invokes the compiler, so it
# must document the flags as accepted-but-unused (and must not expand them
# into a command).
grep -qF 'are accepted (and unused)' scripts/budgets.sh || note 'budgets.sh must document SHIBAC_FLAGS as accepted-but-unused'
sh -n scripts/budgets.sh || note 'budgets.sh does not parse'

# bundle-macos.sh consumes built binaries and never invokes the compiler;
# publish.sh/install-macos.sh do invoke it and must honour the flags.
# (Pattern-pinned, not run under the fake: a run would sign/package.)
grep -qF 'are accepted (and unused)' scripts/bundle-macos.sh || note 'bundle-macos.sh must document SHIBAC_FLAGS as accepted-but-unused'
for f in bundle-macos.sh publish.sh install-macos.sh; do
  sh -n "scripts/$f" || note "scripts/$f does not parse"
done
for f in publish.sh install-macos.sh; do
  grep -qF '"$shibac" $flags build --release' "scripts/$f" || note "scripts/$f must honour SHIBAC/SHIBAC_FLAGS on its build"
done

sh scripts/test_install_swap.sh || note 'install-macos.sh loses the old app on failure'

[ "$fail" = 0 ] || { echo 'test_scripts: FAIL' >&2; exit 1; }
echo 'test_scripts: ok'
