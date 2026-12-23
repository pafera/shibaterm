#!/bin/sh
# Run the Playwright tests of the vite dev server (no app, fixture data).
set -eu
here=$(cd "$(dirname "$0")" && pwd)
# `@playwright/test` is resolved from the spec file upward.
link="$here/node_modules"
if [ ! -e "$link" ]; then
  ln -s ../../gui/node_modules "$link"
  trap 'rm -f "$link"' EXIT
fi
"$here/../../gui/node_modules/.bin/playwright" test -c "$here/playwright.config.ts"
