#!/bin/sh
# The warning count must stay at 0.
#
# `shibac check --tests` prints a final `N warnings` line; any warning fails the gate.
#
#   sh scripts/warnings.sh           fail unless the count is 0
#   sh scripts/warnings.sh --print   print the current count
set -eu
cd "$(dirname "$0")/.."

count() {
  # The last `N warnings` line; `shibac check` prints none when there are zero.
  # A check that exits non-zero did not complete: its count means nothing.
  if ! out=$(${SHIBAC:-shibac} ${SHIBAC_FLAGS:-} check --tests 2>&1); then
    printf '%s\n' "$out" | tail -20 >&2
    echo "warnings: check did not complete (shibac check --tests failed); no count" >&2
    exit 2
  fi
  printf '%s\n' "$out" | sed -n 's/^\([0-9][0-9]*\) warnings\{0,1\}$/\1/p' | tail -1
}

current=$(count) || exit $?
if [ -z "$current" ]; then
  current=0
fi

if [ "${1:-}" = "--print" ]; then
  echo "$current"
  exit 0
fi

if [ "$current" -ne 0 ]; then
  echo "warnings: $current warning(s); the gate requires 0" >&2
  exit 1
fi
echo "warnings: 0"
