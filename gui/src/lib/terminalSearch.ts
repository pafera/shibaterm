import type { ITheme } from '@xterm/xterm';
import type { ISearchOptions } from '@xterm/addon-search';
import { mixColors } from '../uiTheme';

/** The addon exports the option bag but not this member's type. */
export type SearchDecorations = NonNullable<ISearchOptions['decorations']>;

// Weights for mixing accent into the terminal background for match
// highlights. Both stay under 0.5 so the result stays nearer the
// background — full accent luminance would swallow ANSI foreground text on
// some of the 16 themes (light ones with a dark yellow). Mixing, not a
// fixed pair, makes one rule work on all of them.
const MATCH_WEIGHT = 0.3;
const ACTIVE_MATCH_WEIGHT = 0.45;

/**
 * Highlight colours for a search, derived from the terminal theme in
 * effect. `matchOverviewRuler`/`activeMatchColorOverviewRuler` are required
 * by the addon but inert for us — the ruler only paints when `Terminal` is
 * constructed with `overviewRulerWidth`, which we don't set.
 */
export function searchDecorations(theme: ITheme): SearchDecorations {
  const background = theme.background ?? '#000000';
  const accent = theme.yellow ?? '#facc15';
  const foreground = theme.foreground ?? '#ffffff';
  return {
    matchBackground: mixColors(accent, background, MATCH_WEIGHT),
    matchOverviewRuler: accent,
    activeMatchBackground: mixColors(accent, background, ACTIVE_MATCH_WEIGHT),
    // Active match is also the terminal's selection, so the border (not
    // fill alone) distinguishes it from neighbours.
    activeMatchBorder: foreground,
    activeMatchColorOverviewRuler: foreground,
  };
}

/**
 * Label for the search bar's match counter. `index` is the addon's 0-based
 * `resultIndex`, -1 when the active match lies beyond the highlight limit;
 * `count` saturates at that same limit, so "n of m" would lie in both
 * halves there — hence the separate "m+" form.
 */
export function formatMatchCount(query: string, index: number, count: number): string {
  if (query === '') return '';
  if (count === 0) return 'No matches';
  if (index < 0) return `${count}+ matches`;
  return `${index + 1} of ${count}`;
}
