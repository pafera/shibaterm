// The vite alias replaces every `@tauri-apps/*` import with a shim under
// `src/host/` at build time only (the test suite and `tsc` resolve the
// real packages). A member the real package exports but the shim does not
// therefore compiles green everywhere and is `undefined` in the shipped
// bundle. This test pins the shim surface to exactly what production code
// imports today: scan `gui/src/**.{ts,tsx}` (prod files only, no tests),
// collect named imports per `@tauri-apps/*` module, assert subset of the
// allowlist below. Adding a member means adding it to the shim AND here.
import { describe, expect, it } from 'vitest';
// `src/tsconfig.json` excludes node ambient types — see
// `src/lib/typesNodeAlignment.test.ts`.
// @ts-ignore -- see above
import { readdirSync, readFileSync, statSync } from 'node:fs';
// @ts-ignore -- see above
import { fileURLToPath } from 'node:url';
// @ts-ignore -- see above
import { dirname, join, relative } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const guiRoot = join(here, '..', '..');
const srcRoot = join(guiRoot, 'src');

/** Named imports each `@tauri-apps/*` module may carry in prod code. */
const ALLOWLIST: Record<string, string[]> = {
  '@tauri-apps/api/app': ['getVersion'],
  '@tauri-apps/api/core': ['Channel', 'invoke'],
  '@tauri-apps/api/dpi': ['PhysicalPosition'],
  '@tauri-apps/api/event': ['listen'],
  '@tauri-apps/api/mocks': ['mockIPC', 'mockWindows'],
  '@tauri-apps/api/path': ['homeDir'],
  '@tauri-apps/api/webview': ['DragDropEvent', 'getCurrentWebview'],
  '@tauri-apps/api/window': ['getCurrentWindow'],
  '@tauri-apps/plugin-clipboard-manager': ['readImage', 'readText', 'writeText'],
  '@tauri-apps/plugin-dialog': ['open', 'save'],
  '@tauri-apps/plugin-notification': ['isPermissionGranted', 'requestPermission'],
  '@tauri-apps/plugin-opener': ['openUrl'],
};

function* walkTsTsx(dir: string): Generator<string> {
  for (const entry of readdirSync(dir).sort()) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry !== 'node_modules') yield* walkTsTsx(full);
    } else if (entry.endsWith('.ts') || entry.endsWith('.tsx')) {
      yield full;
    }
  }
}

const IMPORT_RE =
  /import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*['"](@tauri-apps\/[^'"]+)['"]/g;

// Prod files only: tests run against the real packages (vi.mock), so a
// test-only import says nothing about what the shipped alias must carry.
function isProdFile(full: string): boolean {
  const name = full.split('/').pop() ?? '';
  return !name.includes('.test.');
}

function parseImports(text: string): Map<string, Set<string>> {
  const found = new Map<string, Set<string>>();
  for (const m of text.matchAll(IMPORT_RE)) {
    const names = found.get(m[2]) ?? new Set<string>();
    for (const part of m[1].split(',')) {
      const trimmed = part.trim().replace(/^type\s+/, '');
      if (!trimmed) continue;
      const name = trimmed.split(/\s+as\s+/)[0].trim();
      if (name) names.add(name);
    }
    found.set(m[2], names);
  }
  return found;
}

describe('@tauri-apps alias surface', () => {
  it('prod imports stay within the pinned shim surface', () => {
    const violations: string[] = [];
    for (const file of walkTsTsx(srcRoot)) {
      if (!isProdFile(file)) continue;
      const rel = relative(guiRoot, file);
      for (const [mod, names] of parseImports(readFileSync(file, 'utf8') as string)) {
        const allowed = new Set(ALLOWLIST[mod] ?? []);
        for (const name of names) {
          if (!allowed.has(name)) {
            violations.push(`${rel}: '${name}' from '${mod}' is not in the alias-surface allowlist`);
          }
        }
      }
    }
    expect(violations).toEqual([]);
    // Whole-tree walk: >5 s default under load.
  }, 30_000);

  it('every allowlist module is aliased in vite.config.ts', () => {
    const viteConfig = readFileSync(join(guiRoot, 'vite.config.ts'), 'utf8') as string;
    for (const mod of Object.keys(ALLOWLIST)) {
      expect(viteConfig).toContain(mod);
    }
  });
});
