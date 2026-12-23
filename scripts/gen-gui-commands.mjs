// Build `data/gui/commands.json`, the GUI command table.
//
// The router dispatches a request by name; this table is the set of names
// the front end invokes, taken from the `invoke('<cmd>'` literals in `gui/src/**`,
// plus the commands that the contract marks `uncalled`:
//
//   node scripts/gen-gui-commands.mjs           write the table
//   node scripts/gen-gui-commands.mjs --check   exit 1 when it differs from a fresh run
//
// No dependencies, no network: node
// alone, so the gate can run it before `npm ci`.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const SRC = path.join(ROOT, 'gui', 'src');
const OUT = path.join(ROOT, 'data', 'gui', 'commands.json');

// Commands with no front-end caller.
const UNCALLED = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'conformance', 'ipc', 'commands.json'), 'utf8'),
)
  .filter((row) => row.uncalled)
  .map((row) => row.cmd);

function walk(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules') walk(full, out);
    } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
      out.push(full);
    }
  }
  return out;
}

/// Every distinct `invoke('<cmd>'` / `invoke<T>('<cmd>'` literal under `gui/src/**`.
/// Prod files only (`*.test.*` excluded): the table is the set of names the
/// shipped front end invokes, so a test-only literal must not add a row
/// (aligns with `conformance/ipc/check_commands.py`). The generic may nest
/// (`invoke<Record<number, X>>('…')`), hence `[^()]*` rather than `[^>]*`.
export function generateTable() {
  const cmds = new Set(UNCALLED);
  for (const file of walk(SRC, [])) {
    if (file.includes('.test.')) continue;
    const text = fs.readFileSync(file, 'utf8');
    for (const m of text.matchAll(/invoke(?:<[^()]*>)?\(\s*['"]([a-z_][a-z0-9_]*)['"]/g)) {
      cmds.add(m[1]);
    }
  }
  return [...cmds].sort().map((cmd) => ({ cmd }));
}

/// The file's bytes: two-space JSON, one trailing newline.
export function render(rows) {
  return JSON.stringify(rows, null, 2) + '\n';
}

function main(argv) {
  const check = argv.includes('--check');
  const text = render(generateTable());
  const rows = JSON.parse(text);
  if (check) {
    let current = null;
    try {
      current = fs.readFileSync(OUT, 'utf8');
    } catch {
      current = null;
    }
    if (current !== text) {
      console.error(`gen-gui-commands: ${path.relative(ROOT, OUT)} is stale; run \`node scripts/gen-gui-commands.mjs\``);
      process.exit(1);
    }
    console.log(`gen-gui-commands: ${rows.length} rows, up to date`);
    return;
  }
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, text);
  console.log(`gen-gui-commands: wrote ${rows.length} rows to ${path.relative(ROOT, OUT)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
