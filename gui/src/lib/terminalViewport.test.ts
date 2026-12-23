import { describe, it, expect } from 'vitest';
import type { Terminal } from '@xterm/xterm';
import { captureViewport } from './terminalViewport';

/** A `Terminal` stub exposing only what `captureViewport` reads. */
function fakeTerm(
  rows: number,
  baseY: number,
  lines: Record<number, string | undefined>,
): Terminal {
  return {
    rows,
    buffer: {
      active: {
        baseY,
        getLine: (n: number) => {
          const text = lines[n];
          if (text === undefined) return undefined;
          return { translateToString: () => text };
        },
      },
    },
  } as unknown as Terminal;
}

describe('captureViewport', () => {
  it('reads exactly `rows` lines starting at baseY, not row 0', () => {
    // baseY is the viewport's top row when scrolled to the bottom — a
    // scrolled-back buffer has plenty of rows before it that must not leak in.
    const term = fakeTerm(2, 5, { 5: 'x', 6: 'y', 0: 'stale', 1: 'stale' });
    expect(captureViewport(term)).toEqual(['x', 'y']);
  });

  it('renders a missing line as an empty string, not a gap', () => {
    const term = fakeTerm(3, 0, { 0: 'a', 2: 'c' });
    expect(captureViewport(term)).toEqual(['a', '', 'c']);
  });

  it('trims trailing blank lines but keeps interior ones', () => {
    const term = fakeTerm(5, 0, { 0: 'a', 1: '', 2: 'b', 3: '', 4: '' });
    expect(captureViewport(term)).toEqual(['a', '', 'b']);
  });

  it('returns an empty array for an all-blank viewport', () => {
    const term = fakeTerm(3, 0, { 0: '', 1: '', 2: '' });
    expect(captureViewport(term)).toEqual([]);
  });

  it('treats a whitespace-only line as blank for trimming purposes', () => {
    const term = fakeTerm(2, 0, { 0: 'a', 1: '   ' });
    expect(captureViewport(term)).toEqual(['a']);
  });
});
