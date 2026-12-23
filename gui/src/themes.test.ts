import { describe, expect, it } from 'vitest';
import type { ChromeTheme } from './themes';
import { CHROME_THEMES, TERMINAL_THEMES, terminalThemeMatching } from './themes';

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255);
  const c = (x: number) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
  return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b);
};

const contrastRatio = (a: string, b: string) => {
  const [la, lb] = [luminance(a), luminance(b)];
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
};

describe('terminalThemeMatching', () => {
  /// The affordance exists because a light chrome over a dark terminal is an
  /// ordinary unguided outcome; the one thing it must never do is produce that.
  it('never pairs a light chrome with a dark terminal, or the reverse', () => {
    for (const [name, chrome] of Object.entries(CHROME_THEMES)) {
      const match = terminalThemeMatching(name);
      expect(match, name).not.toBeNull();
      const terminalBg = TERMINAL_THEMES[match as string].background as string;
      expect(luminance(terminalBg) > 0.5, `${name} → ${match}`).toBe(
        luminance(chrome.bgMain) > 0.5,
      );
    }
  });

  it('resolves to a real terminal theme for every chrome theme', () => {
    for (const name of Object.keys(CHROME_THEMES)) {
      expect(Object.keys(TERMINAL_THEMES)).toContain(terminalThemeMatching(name));
    }
  });

  it('is null for a theme that does not exist', () => {
    expect(terminalThemeMatching('Nonexistent')).toBeNull();
  });
});

// Every built-in chrome theme holds ≥ 4.5:1 (WCAG AA normal text) for text
// roles on every surface they actually render on. textDim is drawn on
// bgMain (DetailPanel), bgBar (StatusBar), bgDeep (Sidebar) and
// controlSurface (e.g. DetailPanel.module.css .emptyHint) — all four must
// clear 4.5:1, not just the large-text 3:1 floor.
describe('chrome theme contrast (WCAG AA)', () => {
  const TEXT_PAIRS: Array<[keyof ChromeTheme, keyof ChromeTheme, number]> = [
    ['textMuted', 'bgDeep', 4.5],
    ['textDim', 'bgMain', 4.5],
    ['textDim', 'bgBar', 4.5],
    ['textDim', 'bgDeep', 4.5],
    ['textDim', 'bgSurface', 4.5],
    ['textDim', 'controlSurface', 4.5],
  ];
  const STATUS_ROLES: ReadonlyArray<keyof ChromeTheme> = [
    'statusWaiting',
    'statusInfo',
    'statusFavorite',
    'statusError',
    'statusInactive',
  ];
  // Mirrors uiTheme.ts's readableTextColor: the accent surfaces render whichever of
  // black/white the luminance crossover picks, so that choice is what must hold 4.5:1.
  const readableTextColor = (hex: string): string =>
    luminance(hex) > 0.1791 ? '#020617' : '#f8fafc';
  const ACCENT_ROLES: ReadonlyArray<keyof ChromeTheme> = ['accentPrimary', 'accentSelected'];
  for (const [name, theme] of Object.entries(CHROME_THEMES)) {
    it(`${name} meets the contrast floor`, () => {
      for (const [role, bg, floor] of TEXT_PAIRS) {
        const ratio = contrastRatio(theme[role], theme[bg]);
        expect(ratio, `${name} ${role} on ${bg}`).toBeGreaterThanOrEqual(floor);
      }
      for (const role of STATUS_ROLES) {
        const ratio = contrastRatio(theme[role], theme.bgDeep);
        expect(ratio, `${name} ${role} on bgDeep`).toBeGreaterThanOrEqual(3.0);
      }
      for (const role of ACCENT_ROLES) {
        const text = readableTextColor(theme[role]);
        const ratio = contrastRatio(text, theme[role]);
        expect(ratio, `${name} ${role} readable text`).toBeGreaterThanOrEqual(4.5);
      }
      const hoverRatio = contrastRatio(theme.hoverText, theme.hoverBg);
      expect(hoverRatio, `${name} hoverText on hoverBg`).toBeGreaterThanOrEqual(4.5);
    });
  }
});

// The error role renders as small text on panels (Modal.module.css `.error`),
// so it needs the AA normal-text floor on bgSurface, not only the large-text
// floor on bgDeep the block above checks.
describe('chrome theme status text on panels (WCAG AA)', () => {
  it('clears the normal-text floor for error text on bgSurface', () => {
    for (const [name, theme] of Object.entries(CHROME_THEMES)) {
      const ratio = contrastRatio(theme.statusError, theme.bgSurface);
      expect(ratio, `${name} statusError on bgSurface`).toBeGreaterThanOrEqual(4.5);
    }
  });
});

// Light-background terminal themes need darker ANSI colors than their dark
// counterparts to hold 4.5:1 — yellow, green and cyan (and their bright
// variants) are the hues most likely to wash out against a light background.
describe('light terminal theme ANSI contrast (WCAG AA)', () => {
  const ANSI_ROLES = [
    'yellow',
    'green',
    'cyan',
    'brightYellow',
    'brightGreen',
    'brightCyan',
  ] as const;
  for (const [name, theme] of Object.entries(TERMINAL_THEMES)) {
    const bg = theme.background as string;
    if (luminance(bg) <= 0.5) continue; // dark themes: lighter ANSI colors are the correct direction
    it(`${name} ANSI colors meet the contrast floor against its background`, () => {
      for (const role of ANSI_ROLES) {
        const ratio = contrastRatio(theme[role] as string, bg);
        expect(ratio, `${name} ${role} on background`).toBeGreaterThanOrEqual(4.5);
      }
    });
  }
});
