import { describe, it, expect } from 'vitest';
import { formatMatchCount, searchDecorations } from './terminalSearch';
import { TERMINAL_THEMES } from '../themes';

describe('formatMatchCount', () => {
  it('says nothing until there is a query', () => {
    expect(formatMatchCount('', -1, 0)).toBe('');
    // A stale count from the previous query must not survive an emptied box.
    expect(formatMatchCount('', 3, 12)).toBe('');
  });

  it('reports a position within the results', () => {
    // resultIndex is 0-based; users count from 1.
    expect(formatMatchCount('err', 0, 12)).toBe('1 of 12');
    expect(formatMatchCount('err', 11, 12)).toBe('12 of 12');
  });

  it('distinguishes no matches from an uncounted overflow', () => {
    expect(formatMatchCount('err', -1, 0)).toBe('No matches');
    // The addon stops highlighting at its limit and reports -1 for the active
    // match, so neither half of "n of m" would be true.
    expect(formatMatchCount('err', -1, 1000)).toBe('1000+ matches');
  });
});

describe('searchDecorations', () => {
  const hex = /^#[0-9a-f]{6}$/;
  const luminance = (color: string) =>
    [1, 3, 5].reduce((sum, at) => sum + Number.parseInt(color.slice(at, at + 2), 16), 0) / 3;

  it('emits opaque #rrggbb colours for every shipped theme', () => {
    // The addon documents #RRGGBB for match backgrounds — an alpha suffix (which
    // several themes use for selectionBackground) is not accepted there.
    for (const [name, theme] of Object.entries(TERMINAL_THEMES)) {
      const { matchBackground, activeMatchBackground } = searchDecorations(theme);
      expect(matchBackground, name).toMatch(hex);
      expect(activeMatchBackground, name).toMatch(hex);
    }
  });

  it('keeps highlights nearer the background than the accent, on dark and light themes alike', () => {
    // This is what makes one rule work across all 16 themes: a match repaints
    // only the cell background, so a highlight that drifted to the accent's own
    // luminance would swallow the foreground text on some of them.
    // 'Solarized' is one of the light themes, and its yellow (#b58900) is
    // *darker* than its background — the case a fixed highlight colour fails.
    for (const name of ['Dark', 'Solarized']) {
      const theme = TERMINAL_THEMES[name];
      const background = luminance(theme.background!);
      const accent = luminance(theme.yellow!);
      const { matchBackground, activeMatchBackground } = searchDecorations(theme);
      for (const highlight of [matchBackground!, activeMatchBackground!]) {
        expect(Math.abs(luminance(highlight) - background), name).toBeLessThan(
          Math.abs(luminance(highlight) - accent),
        );
      }
      // …but far enough from it to be visible at all.
      expect(luminance(matchBackground!), name).not.toBe(background);
    }
  });

  it('leans the active match further toward the accent than the rest', () => {
    const { matchBackground, activeMatchBackground } = searchDecorations(TERMINAL_THEMES.Dark);
    expect(luminance(activeMatchBackground!)).toBeGreaterThan(luminance(matchBackground!));
  });
});
