/**
 * WCAG contrast, for the one settings section that can make the app
 * unreadable: 19 UI colours are individually overridable, so `text_primary`
 * equal to `bg_main` is representable — and the fix control then lives in a
 * panel that just went invisible. Built-in themes hold their own contrast
 * (see the theme test); this helper is only for user overrides on top, and
 * the panel names failing pairs next to a Reset guaranteed legible.
 */

/** Below this, WCAG 2.1 fails AA for normal-size text. */
export const AA_NORMAL_TEXT = 4.5;
/** Below this, AA fails even for large text — the "this is unreadable" line. */
export const AA_LARGE_TEXT = 3;

/** `#rgb` / `#rrggbb` to 0–255 components, or `null` for anything else. */
export function parseHex(hex: string): [number, number, number] | null {
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(hex);
  if (short) {
    return [
      Number.parseInt(short[1] + short[1], 16),
      Number.parseInt(short[2] + short[2], 16),
      Number.parseInt(short[3] + short[3], 16),
    ];
  }
  const long = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!long) return null;
  return [Number.parseInt(long[1], 16), Number.parseInt(long[2], 16), Number.parseInt(long[3], 16)];
}

/** WCAG relative luminance, 0 (black) to 1 (white). */
function luminance([r, g, b]: [number, number, number]): number {
  const channel = (raw: number) => {
    const c = raw / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/**
 * Contrast ratio between two hex colours, 1 (identical) to 21 (black on white).
 * `null` when either colour is unreadable as hex — the caller shows nothing
 * rather than a fabricated ratio.
 */
export function contrastRatio(a: string, b: string): number | null {
  const [ca, cb] = [parseHex(a), parseHex(b)];
  if (!ca || !cb) return null;
  const [la, lb] = [luminance(ca), luminance(cb)];
  const [lighter, darker] = la > lb ? [la, lb] : [lb, la];
  return (lighter + 0.05) / (darker + 0.05);
}

export interface ContrastPair {
  /** Foreground colour key. */
  fg: string;
  /** Background colour key. */
  bg: string;
  /** How the pair reads to a user, e.g. "Primary text on the main background". */
  label: string;
}

/**
 * The pairs actually worth checking — not every foreground against every
 * background (171 pairs, mostly noise), but the ones the stylesheet renders,
 * including the settings panel's own text.
 */
export const CHECKED_CONTRAST_PAIRS: readonly ContrastPair[] = [
  { fg: 'text_primary', bg: 'bg_main', label: 'Primary text on the main background' },
  { fg: 'text_primary', bg: 'bg_surface', label: 'Primary text on panels' },
  { fg: 'text_secondary', bg: 'bg_surface', label: 'Secondary text on panels' },
  { fg: 'text_muted', bg: 'bg_deep', label: 'Muted text in the sidebar' },
  { fg: 'text_dim', bg: 'bg_bar', label: 'Dim text on the bars' },
  { fg: 'hover_text', bg: 'hover_bg', label: 'Text on a hovered row' },
  { fg: 'accent_primary', bg: 'bg_surface', label: 'Accent on panels' },
] as const;

export interface ContrastWarning {
  label: string;
  ratio: number;
  /** True when the pair fails even the large-text threshold. */
  severe: boolean;
}

/**
 * Pairs from [`CHECKED_CONTRAST_PAIRS`] that fall below AA, worst first —
 * the panel shows a bounded number, and the one at 1.0 (identical fg/bg) is
 * the one that matters.
 */
export function contrastWarnings(colors: Record<string, string>): ContrastWarning[] {
  const out: ContrastWarning[] = [];
  for (const pair of CHECKED_CONTRAST_PAIRS) {
    const fg = colors[pair.fg];
    const bg = colors[pair.bg];
    if (fg === undefined || bg === undefined) continue;
    const ratio = contrastRatio(fg, bg);
    if (ratio === null || ratio >= AA_NORMAL_TEXT) continue;
    out.push({ label: pair.label, ratio, severe: ratio < AA_LARGE_TEXT });
  }
  return out.sort((a, b) => a.ratio - b.ratio);
}
