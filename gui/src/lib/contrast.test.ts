import { describe, expect, it } from 'vitest';
import {
  AA_LARGE_TEXT,
  AA_NORMAL_TEXT,
  CHECKED_CONTRAST_PAIRS,
  contrastRatio,
  contrastWarnings,
  parseHex,
} from './contrast';
import { UI_COLOR_KEYS } from '../types';

describe('parseHex', () => {
  it('reads both hex lengths', () => {
    expect(parseHex('#fff')).toEqual([255, 255, 255]);
    expect(parseHex('#FFFFFF')).toEqual([255, 255, 255]);
    expect(parseHex('#0a0b0c')).toEqual([10, 11, 12]);
  });

  it('refuses anything else', () => {
    for (const bad of ['fff', '#ff', '#gggggg', 'rgb(0,0,0)', '']) {
      expect(parseHex(bad), bad).toBeNull();
    }
  });
});

describe('contrastRatio', () => {
  it('is 21 for black on white and 1 for a colour on itself', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#3b82f6', '#3b82f6')).toBeCloseTo(1, 5);
  });

  it('is symmetric', () => {
    expect(contrastRatio('#123456', '#abcdef')).toBeCloseTo(
      contrastRatio('#abcdef', '#123456') as number,
      10,
    );
  });

  /// An unmeasured number must not look like a measurement — the same rule
  /// `heapSample` follows for an engine with no `performance.memory`.
  it('is null rather than a fabricated ratio for an unreadable colour', () => {
    expect(contrastRatio('not-a-colour', '#ffffff')).toBeNull();
  });
});

describe('contrastWarnings', () => {
  /** Every checked key set to one colour, then overridden per test. */
  const flat = (fill: string) =>
    Object.fromEntries(UI_COLOR_KEYS.map((k) => [k, fill])) as Record<string, string>;

  it('says nothing about a legible palette', () => {
    expect(
      contrastWarnings({
        ...flat('#ffffff'),
        text_primary: '#000000',
        text_secondary: '#000000',
        text_muted: '#000000',
        text_dim: '#000000',
        hover_text: '#000000',
        accent_primary: '#000000',
      }),
    ).toEqual([]);
  });

  /// The representable disaster: foreground identical to background, with the
  /// only escape inside the panel that just became invisible.
  it('flags text that is the same colour as its background', () => {
    const warnings = contrastWarnings(flat('#202020'));
    expect(warnings.length).toBeGreaterThan(0);
    expect(warnings[0].ratio).toBeCloseTo(1, 5);
    expect(warnings[0].severe).toBe(true);
  });

  it('orders worst first', () => {
    const colors = flat('#ffffff');
    colors.text_primary = '#ffffff'; // 1:1 against bg_main
    colors.text_secondary = '#999999'; // poor, but not invisible
    colors.text_muted = '#000000';
    colors.text_dim = '#000000';
    colors.hover_text = '#000000';
    colors.accent_primary = '#000000';
    const warnings = contrastWarnings(colors);
    expect(warnings[0].ratio).toBeLessThanOrEqual(warnings[1]?.ratio ?? Infinity);
  });

  it('distinguishes "below AA" from "unreadable"', () => {
    const colors = {
      ...flat('#ffffff'),
      text_secondary: '#000000',
      text_muted: '#000000',
      text_dim: '#000000',
      hover_text: '#000000',
      accent_primary: '#000000',
      // ~3.5:1 against white — fails AA for normal text, passes for large.
      text_primary: '#949494',
    };
    const [warning] = contrastWarnings(colors);
    expect(warning.ratio).toBeLessThan(AA_NORMAL_TEXT);
    expect(warning.ratio).toBeGreaterThan(AA_LARGE_TEXT);
    expect(warning.severe).toBe(false);
  });

  it('skips a pair whose colours are missing rather than guessing', () => {
    expect(contrastWarnings({})).toEqual([]);
  });

  /// A pair naming a key that no longer exists would silently stop being
  /// checked — the failure mode a list of string keys has.
  it('names only real colour keys', () => {
    for (const pair of CHECKED_CONTRAST_PAIRS) {
      expect(UI_COLOR_KEYS, pair.fg).toContain(pair.fg);
      expect(UI_COLOR_KEYS, pair.bg).toContain(pair.bg);
    }
  });
});
