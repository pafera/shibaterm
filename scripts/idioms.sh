#!/bin/sh
# The idiom count must stay at 0.
#
# `shibac check --canonical --json --tests` reports every construct that has a
# more idiomatic shibalang spelling — an `as_str()` call where `as_str_arg`
# would do, a `String::from` literal, a `let ... else` that is really an
# `if let`. `shibac fix` applies the certain ones; the rest are fixed by hand. Any idiom fails the gate.
#
# Count with `grep -o … | wc -l`, never `grep -c`: the whole report is one JSON
# line, and a clean build folds the W0006 spellings into it.
#
#   sh scripts/idioms.sh           fail unless the count is 0
#   sh scripts/idioms.sh --print   print the current count
set -eu
cd "$(dirname "$0")/.."

count() {
  out=$(${SHIBAC:-shibac} ${SHIBAC_FLAGS:-} check --canonical --json --tests 2>/dev/null || true)
  idioms=$(printf '%s' "$out" | grep -o '"idiom":' | wc -l | tr -d ' ')
  spellings=$(printf '%s' "$out" | grep -o '"code":"W0006"' | wc -l | tr -d ' ')
  echo $((idioms + spellings))
}

current=$(count)

if [ "${1:-}" = "--print" ]; then
  echo "$current"
  exit 0
fi

if [ "$current" -ne 0 ]; then
  echo "idioms: $current idiom(s); the gate requires 0" >&2
  echo "idioms: run \`shibac fix\` on the files you own" >&2
  exit 1
fi
echo "idioms: 0"
