import { describe, it, expect } from 'vitest';
import { normalizeLines, normalizeSelection } from './clipboardNormalize';

describe('normalizeLines — framing strip', () => {
  it('strips leading and trailing vertical framers with padding', () => {
    const input = ['│  hello world  │', '│  second line  │'];
    expect(normalizeLines(input)).toBe('hello world\nsecond line');
  });

  it('strips trailing framer only', () => {
    const input = ['hello │'];
    expect(normalizeLines(input)).toBe('hello');
  });

  it('leaves plain text untouched', () => {
    const input = ['ls -la', 'total 8', 'drwxr-xr-x'];
    expect(normalizeLines(input)).toBe('ls -la\ntotal 8\ndrwxr-xr-x');
  });

  it('strips half-block frames (▌ and ▐)', () => {
    const input = ['▌  gemini output  ▐'];
    expect(normalizeLines(input)).toBe('gemini output');
  });

  it('strips dashed vertical framers (┆┇┊┋╎╏)', () => {
    const input = ['┆  dashed  ┇', '╎  more    ╏'];
    expect(normalizeLines(input)).toBe('dashed\nmore');
  });

  it('preserves markdown markers as content', () => {
    const input = ['> quoted', '# heading', '- bullet', '* star'];
    expect(normalizeLines(input)).toBe('> quoted\n# heading\n- bullet\n* star');
  });
});

describe('normalizeLines — trailing whitespace', () => {
  it('strips trailing spaces left by repaint-clearing TUIs', () => {
    const input = ['hello world      ', 'second line   '];
    expect(normalizeLines(input)).toBe('hello world\nsecond line');
  });

  it('strips trailing tabs', () => {
    const input = ['code();\t\t'];
    expect(normalizeLines(input)).toBe('code();');
  });

  it('strips trailing whitespace inside framed panels', () => {
    const input = ['│ hello   │   ', '│ world   │'];
    expect(normalizeLines(input)).toBe('hello\nworld');
  });

  it('preserves leading indentation', () => {
    const input = ['  indented   ', '    more   '];
    expect(normalizeLines(input)).toBe('  indented\n    more');
  });
});

describe('normalizeLines — blank-run collapse', () => {
  it('collapses runs of ≥2 blank lines to one', () => {
    const input = ['a', '', '', '', 'b'];
    expect(normalizeLines(input)).toBe('a\n\nb');
  });

  it('preserves a single blank line between content', () => {
    const input = ['a', '', 'b'];
    expect(normalizeLines(input)).toBe('a\n\nb');
  });

  it('trims leading blank lines', () => {
    const input = ['', '', 'content'];
    expect(normalizeLines(input)).toBe('content');
  });

  it('trims trailing blank lines', () => {
    const input = ['content', '', ''];
    expect(normalizeLines(input)).toBe('content');
  });

  it('returns empty string for all-blank input', () => {
    expect(normalizeLines(['', '', ''])).toBe('');
  });

  it('returns empty string for empty input', () => {
    expect(normalizeLines([])).toBe('');
  });

  it('collapses blank runs created by framer stripping', () => {
    // A panel with a blank padding row between two prose rows:
    //   │  first   │
    //   │          │   <-- becomes "" after stripping
    //   │  second  │
    const input = ['│  first   │', '│          │', '│  second  │'];
    expect(normalizeLines(input)).toBe('first\n\nsecond');
  });
});

/**
 * `normalizeSelection` — the half that reads xterm.
 *
 * `normalizeLines` above is pure and was covered; everything that talks to the
 * terminal was not, which left the rule this module exists for — a soft-wrapped
 * line is *one* line, not one per screen row — asserted by nothing. That rule is
 * why pasting a copied command works: a wrapped `npm run …` split across two
 * rows would otherwise paste with a newline in the middle and execute half of it.
 */
describe('normalizeSelection — reading the terminal', () => {
  interface Row {
    text: string;
    /** True when this row is a continuation of the one above it. */
    wrapped?: boolean;
    /** Row absent from the buffer entirely — xterm returns null past the end. */
    missing?: boolean;
  }

  /**
   * The narrow slice of `Terminal` this function touches. Cast at the boundary
   * because the real type is enormous and everything outside these four members
   * is unreachable from here; the surface itself is pinned by
   * `lib/xtermSurface.test.ts`.
   */
  function fakeTerminal(
    rows: Row[],
    selection: { start: { x: number; y: number }; end: { x: number; y: number } } | null,
  ) {
    return {
      getSelectionPosition: () => selection ?? undefined,
      buffer: {
        active: {
          getLine(y: number) {
            const row = rows[y];
            if (!row || row.missing) return undefined;
            return {
              isWrapped: row.wrapped ?? false,
              length: row.text.length,
              // The real `translateToString(trimRight, start, end)` slices the
              // row's cells; `trimRight` drops unwritten trailing cells, which
              // for a string fixture is the same as not padding it.
              translateToString: (_trimRight: boolean, start: number, end: number) =>
                row.text.slice(start, end),
            };
          },
        },
      },
    } as unknown as Parameters<typeof normalizeSelection>[0];
  }

  it('returns nothing when there is no selection', () => {
    expect(normalizeSelection(fakeTerminal([{ text: 'anything' }], null))).toBe('');
  });

  it('reads one row between the selection columns', () => {
    const term = fakeTerminal([{ text: 'npm run tauri dev' }], {
      start: { x: 4, y: 0 },
      end: { x: 8, y: 0 },
    });
    // 'run', not 'run ': the selection's own trailing space is removed by the
    // same trailing-whitespace strip a manual copy gets — see the suite above.
    expect(normalizeSelection(term)).toBe('run');
  });

  /**
   * The first row starts at the selection's column and the last row stops at
   * it; every row in between is taken whole. Getting this wrong truncates the
   * middle of a multi-line copy.
   */
  it('takes the partial first and last rows and the whole ones between', () => {
    const term = fakeTerminal([{ text: 'xxfirst' }, { text: 'middle' }, { text: 'lastyy' }], {
      start: { x: 2, y: 0 },
      end: { x: 4, y: 2 },
    });
    expect(normalizeSelection(term)).toBe('first\nmiddle\nlast');
  });

  /**
   * The rule this module exists for. A row flagged `isWrapped` is a
   * continuation, so it joins the row above rather than becoming its own line.
   */
  it('joins a soft-wrapped row onto the line it continues', () => {
    const term = fakeTerminal(
      [{ text: 'npm run tauri ' }, { text: 'dev --release', wrapped: true }],
      { start: { x: 0, y: 0 }, end: { x: 13, y: 1 } },
    );
    expect(normalizeSelection(term)).toBe('npm run tauri dev --release');
  });

  it('keeps a hard-wrapped row as its own line', () => {
    const term = fakeTerminal([{ text: 'one' }, { text: 'two', wrapped: false }], {
      start: { x: 0, y: 0 },
      end: { x: 3, y: 1 },
    });
    expect(normalizeSelection(term)).toBe('one\ntwo');
  });

  it('joins a run of three wrapped rows into one line', () => {
    const term = fakeTerminal(
      [{ text: 'aaa' }, { text: 'bbb', wrapped: true }, { text: 'ccc', wrapped: true }],
      { start: { x: 0, y: 0 }, end: { x: 3, y: 2 } },
    );
    expect(normalizeSelection(term)).toBe('aaabbbccc');
  });

  /** A row the buffer no longer has is skipped, not rendered as a blank line. */
  it('skips a row the buffer cannot produce', () => {
    const term = fakeTerminal([{ text: 'kept' }, { text: '', missing: true }, { text: 'also' }], {
      start: { x: 0, y: 0 },
      end: { x: 4, y: 2 },
    });
    expect(normalizeSelection(term)).toBe('kept\nalso');
  });

  /**
   * The last row of a selection can itself be flagged wrapped — the line it
   * continues runs off the bottom of the selection — and the accumulated text
   * must still be flushed rather than dropped.
   */
  it('flushes a partial line left over at the end of the selection', () => {
    const term = fakeTerminal([{ text: 'head' }, { text: 'tail', wrapped: true }], {
      start: { x: 0, y: 0 },
      end: { x: 4, y: 1 },
    });
    expect(normalizeSelection(term)).toBe('headtail');
  });

  /** The read half feeds the pure half, so framers and padding still go. */
  it('runs the result through the same normalisation a manual copy gets', () => {
    const term = fakeTerminal([{ text: '│  framed  │   ' }, { text: '' }, { text: '' }], {
      start: { x: 0, y: 0 },
      end: { x: 0, y: 2 },
    });
    expect(normalizeSelection(term)).toBe('framed');
  });
});
