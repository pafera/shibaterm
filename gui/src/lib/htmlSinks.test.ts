import { describe, expect, it } from 'vitest';

/**
 * The renderer is a local-code-execution principal by construction:
 * `spawn_shell` + `write_pty` run anything as the user, so every other control
 * in this codebase is defense-in-depth behind "the webview is never
 * compromised". That reduces the whole model to keeping HTML injection out of
 * the DOM, which makes the absence of markup sinks the load-bearing property
 * rather than a style preference.
 *
 * eslint's `no-restricted-syntax` block already refuses two of these, but it
 * sees only `**\/*.{ts,tsx}` and only the two syntactic shapes spelled out
 * there — `el['inner' + 'HTML']`, `insertAdjacentHTML`, a `Range.createContextualFragment`,
 * or a sink introduced in an `.mjs` build script all pass it. This is the
 * structural gate: a substring scan over every source file the app ships,
 * failing on the whole sink family regardless of how it is spelled.
 */

// `?raw` rather than `node:fs`: @types/node is deliberately not a dependency
// here, and the glob resolves against the same tree the bundler walks.
const sources = import.meta.glob('/src/**/*.{ts,tsx}', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

/**
 * Every way a string becomes markup. `outerHTML` and `innerHTML` are read
 * sinks too (a getter is harmless), but the scan cannot tell a read from a
 * write and the codebase has no legitimate use of either, so the blunt rule is
 * the enforceable one.
 */
const SINKS = [
  'innerHTML',
  'outerHTML',
  'insertAdjacentHTML',
  'dangerouslySetInnerHTML',
  'document.write',
  'createContextualFragment',
  'DOMParser',
];

describe('HTML injection sinks', () => {
  it('has no source file that turns a string into markup', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(100);

    const offenders: string[] = [];
    for (const [path, text] of Object.entries(sources)) {
      // This file names every sink in order to forbid them.
      if (path.endsWith('htmlSinks.test.ts')) continue;
      for (const sink of SINKS) {
        if (text.includes(sink)) offenders.push(`${path}: ${sink}`);
      }
    }

    expect(
      offenders,
      'Terminal output reaches the DOM as JSX text nodes, which React escapes. ' +
        'A markup sink is the one change that turns an xterm parsing bug into ' +
        'code execution — see "Terminal text is never markup" in docs/architecture.md.',
    ).toEqual([]);
  });
});
