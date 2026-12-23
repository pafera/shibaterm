import { describe, it, expect } from 'vitest';
// Read from disk: Vitest's CSS handling hands a `?raw` import back empty.
// `src/tsconfig.json` excludes node ambient types — see typesNodeAlignment.test.ts.
// @ts-ignore -- see above
import { readdirSync, readFileSync } from 'node:fs';
// @ts-ignore -- see above
import { fileURLToPath } from 'node:url';
// @ts-ignore -- see above
import { dirname, join } from 'node:path';
import { effectiveFontFamily, MONO_FONT_FAMILY } from './fonts';

// Every stylesheet in src, so the guard covers files added later.
const srcDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const stylesheets: Record<string, string> = Object.fromEntries(
  (readdirSync(srcDir, { recursive: true }) as string[])
    .filter((path) => path.endsWith('.css'))
    .map((path) => [path, readFileSync(join(srcDir, path), 'utf8') as string]),
);

describe('effectiveFontFamily', () => {
  it('replaces the bare generic with named faces', () => {
    expect(effectiveFontFamily('monospace')).toBe(MONO_FONT_FAMILY);
    expect(effectiveFontFamily(' Monospace ')).toBe(MONO_FONT_FAMILY);
  });

  it('keeps a family the user named', () => {
    expect(effectiveFontFamily('"Adwaita Mono", monospace')).toBe('"Adwaita Mono", monospace');
  });

  it('ends the list on the generic, so a machine with none of the faces still gets one', () => {
    expect(MONO_FONT_FAMILY.trim().endsWith(', monospace')).toBe(true);
  });
});

describe('stylesheets', () => {
  it('found the stylesheets to check', () => {
    expect(Object.keys(stylesheets).length).toBeGreaterThan(10);
  });

  it('set monospace text through var(--ui-mono), never a generic family', () => {
    // A generic family has zero metrics under WebKitGTK and collapses inline boxes.
    const offenders = Object.entries(stylesheets).flatMap(([path, css]) =>
      [...css.matchAll(/font-family:[^;]*\bmonospace\b[^;]*;/g)].map((m) => `${path}: ${m[0]}`),
    );
    expect(offenders).toEqual([]);
  });
});
