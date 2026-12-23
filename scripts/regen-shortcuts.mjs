#!/usr/bin/env node
/**
 * Regenerate the global shortcut table in docs/guide.md from `SHORTCUT_ACTIONS`
 * (plus the tab jumps and the two native-menu accelerators). A test in
 * src/config/guide_claims_tests.shiba fails when the table is stale.
 *
 *   node scripts/regen-shortcuts.mjs           # rewrite in place
 *   node scripts/regen-shortcuts.mjs --check   # exit 1 if stale
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');

const START = '<!-- BEGIN AUTO-GENERATED SHORTCUTS -->';
const END = '<!-- END AUTO-GENERATED SHORTCUTS -->';

function parseShortcuts() {
  const src = readFileSync(resolve(ROOT, 'gui/src/lib/keybindings.ts'), 'utf8');
  const block = src.match(/SHORTCUT_ACTIONS[^=]*=\s*\[([\s\S]*?)\]\s*as const;/);
  if (!block) throw new Error('SHORTCUT_ACTIONS block not found in keybindings.ts');
  // Two-pass parse: split on the `{ id:` marker, then extract each field —
  // one regex over a whole entry cannot survive a field being reordered.
  const entries = [];
  const raw = block[1];
  const chunks = raw
    .split(/,\s*\{\s*id:/)
    .map((c, i) => (i === 0 ? c.replace(/^\s*\{\s*id:/, '') : c));
  for (const chunk of chunks) {
    const id = chunk.match(/\s*'([^']+)'/);
    const label = chunk.match(/label:\s*'([^']+)'/);
    const desc = chunk.match(/description:\s*(?:'([^']*)'|"([^"]*)")/);
    const chord = chunk.match(/defaultChord:\s*'([^']+)'/);
    if (id && label && chord) {
      entries.push({
        id: id[1],
        label: label[1],
        description: desc ? (desc[1] ?? desc[2] ?? '') : '',
        defaultChord: chord[1],
      });
    }
  }
  if (entries.length === 0) throw new Error('parsed zero shortcut actions');
  return entries;
}

function parseMenuAccelerators() {
  const src = readFileSync(resolve(ROOT, 'gui/src/lib/shortcutReference.ts'), 'utf8');
  const settings = src.match(/settings:\s*'([^']+)'/);
  const newWindow = src.match(/newWindow:\s*'([^']+)'/);
  if (!settings || !newWindow)
    throw new Error('MENU_ACCELERATORS not found in shortcutReference.ts');
  return { settings: settings[1], newWindow: newWindow[1] };
}

function parseMaxTabIndex() {
  const src = readFileSync(resolve(ROOT, 'gui/src/lib/keybindings.ts'), 'utf8');
  const m = src.match(/MAX_TAB_INDEX_CHORD\s*=\s*(\d+)/);
  if (!m) throw new Error('MAX_TAB_INDEX_CHORD not found');
  return Number(m[1]);
}

const CODE_LABELS = {
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Comma: ',',
  BracketLeft: '[',
  BracketRight: ']',
};

function labelForCode(code) {
  if (CODE_LABELS[code]) return CODE_LABELS[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  return code;
}

/** `CmdOrCtrl+Shift+KeyM` → `Cmd+Shift+M`. */
function formatChord(chord) {
  const parts = chord.split('+').map((p) => (p === 'CmdOrCtrl' ? 'Cmd' : p));
  parts.push(labelForCode(parts.pop()));
  return `\`${parts.join('+')}\``;
}

function buildTable() {
  const actions = parseShortcuts();
  const menu = parseMenuAccelerators();
  const maxTab = parseMaxTabIndex();

  const rows = [];
  for (const a of actions) rows.push([formatChord(a.defaultChord), a.label, a.description]);
  rows.push([
    `\`Cmd+1\` … \`Cmd+${maxTab}\``,
    `Switch to tab N`,
    `Jump straight to the Nth tab in the strip, up to ${maxTab}.`,
  ]);
  rows.push([formatChord(menu.settings), 'Open Settings', 'Native menu accelerator.']);
  rows.push([
    formatChord(menu.newWindow),
    'New window',
    'Open a second ShibaTerm window with its own tabs.',
  ]);

  const colWidths = [0, 0, 0];
  const header = ['Key', 'Action', 'Description'];
  for (const cells of [header, ...rows]) {
    for (let i = 0; i < 3; i++) colWidths[i] = Math.max(colWidths[i], cells[i].length);
  }
  const pad = (s, i) => s + ' '.repeat(colWidths[i] - s.length);
  const line = (cells) => `| ${cells.map((c, i) => pad(c, i)).join(' | ')} |`;
  const sep = `| ${colWidths.map((w) => '-'.repeat(w)).join(' | ')} |`;
  return [line(header), sep, ...rows.map(line)].join('\n');
}

function rewrite(guide, table) {
  const startIdx = guide.indexOf(START);
  const endIdx = guide.indexOf(END);
  if (startIdx === -1 || endIdx === -1) {
    throw new Error(`docs/guide.md is missing the ${START} / ${END} markers`);
  }
  const before = guide.slice(0, startIdx + START.length);
  const after = guide.slice(endIdx);
  return `${before}\n\n${table}\n\n${after}`;
}

const guidePath = resolve(ROOT, 'docs/guide.md');
const guide = readFileSync(guidePath, 'utf8');
const table = buildTable();
const next = rewrite(guide, table);

const check = process.argv.includes('--check');
if (check) {
  if (next !== guide) {
    process.stderr.write(
      'docs/guide.md shortcut table is stale — run: node scripts/regen-shortcuts.mjs\n',
    );
    process.exit(1);
  }
  process.stdout.write('docs/guide.md shortcut table is up to date.\n');
} else {
  if (next !== guide) writeFileSync(guidePath, next);
  process.stdout.write(`Wrote shortcut table (${table.split('\n').length - 2} rows).\n`);
}
