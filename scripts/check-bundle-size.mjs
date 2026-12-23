#!/usr/bin/env node
//
// Fail when the launch bundle grows past its budget. The app reads the bundle from
// disk, so there is no download to notice, but the WebView parses all of it on its
// main thread at every launch and every watchdog reload.
//
// The budgets are a little above the current size. Raise one only with a reason.
//
// Usage:
//   npm --prefix gui run build && (cd gui && node ../scripts/check-bundle-size.mjs)

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const DIST = 'dist';
const ASSETS = join(DIST, 'assets');

// Budgets in bytes, per chunk group, and what each one is.
//
// Split at all because one number cannot say the thing worth saying: `@xterm/*`
// is roughly half the bytes and moves only when the dependency is upgraded,
// which would otherwise mask — or be blamed for — growth in the app's own code.
// See the `manualChunks` comment in `vite.config.ts`.
//
// `match` runs against the launch-eager chunk set (below), not a filename
// guess: an entry-point script and everything `index.html` names with
// `<link rel="modulepreload">` are what the WebView actually parses before
// the first paint, whatever Rollup happened to name the file. A prefix match
// against `dist/assets/*.js` used to miss every eager chunk that wasn't named
// `index-*`/`jsx-runtime-*` — a lazy import that stops being lazy (or a new
// dependency Rollup hoists into its own eager chunk) would grow the launch
// parse and this file would say nothing.
const BUDGETS = [
  {
    label: 'app (everything loaded at launch except the emulator)',
    match: (name) => !name.startsWith('xterm-'),
    maxBytes: 420_000,
  },
  {
    label: 'xterm (the terminal emulator)',
    match: (name) => name.startsWith('xterm-'),
    maxBytes: 470_000,
  },
];

let html;
try {
  html = readFileSync(join(DIST, 'index.html'), 'utf8');
} catch {
  console.error(`No ${DIST}/index.html — run \`npm run build\` first.`);
  process.exit(2);
}

// Every script the page loads eagerly: the entry point itself, plus every
// chunk it modulepreloads. A lazy `import()` (Settings, the search addon,
// TabBarDnd) gets its own chunk that appears in neither list, which is the
// distinction this file exists to keep — see the `manualChunks` comment.
const eagerFiles = [
  ...html.matchAll(/<script[^>]+type="module"[^>]+src="([^"]+)"/g),
  ...html.matchAll(/<link[^>]+rel="modulepreload"[^>]+href="([^"]+)"/g),
].map((m) => m[1].split('/').pop());

if (eagerFiles.length === 0) {
  console.error(`No eager <script>/modulepreload entries found in ${DIST}/index.html.`);
  process.exit(2);
}

let dirFiles;
try {
  dirFiles = new Set(readdirSync(ASSETS));
} catch {
  console.error(`No ${ASSETS}/ — run \`npm run build\` first.`);
  process.exit(2);
}

let failed = false;
for (const budget of BUDGETS) {
  const matched = eagerFiles.filter(budget.match);
  if (matched.length === 0) {
    // A renamed or vanished chunk means the budget is measuring nothing, which
    // reads as a pass and is worse than a failure.
    console.error(`FAIL  ${budget.label}: no chunk matched — has the build output changed?`);
    failed = true;
    continue;
  }
  let bytes = 0;
  for (const name of matched) {
    if (!dirFiles.has(name)) {
      console.error(`FAIL  ${budget.label}: ${name} is in index.html but missing from ${ASSETS}/`);
      failed = true;
      continue;
    }
    bytes += statSync(join(ASSETS, name)).size;
  }
  const kib = (n) => `${Math.round(n / 1024)} KiB`;
  if (bytes > budget.maxBytes) {
    console.error(
      `FAIL  ${budget.label}: ${kib(bytes)} exceeds the ${kib(budget.maxBytes)} budget\n` +
        `      ${matched.join(', ')}\n` +
        `      Either defer something out of the launch parse (see\n` +
        `      TerminalInstance.loadSearchAddon for the pattern) or raise the\n` +
        `      budget in this file with a reason.`,
    );
    failed = true;
  } else {
    console.log(`ok    ${budget.label}: ${kib(bytes)} / ${kib(budget.maxBytes)}`);
  }
}

process.exit(failed ? 1 : 0);
