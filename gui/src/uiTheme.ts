import { CHROME_THEMES } from './themes';
import type { AppearanceConfig, UiColorKey } from './types';
import { UI_COLOR_KEYS } from './types';
import { uiFontScale } from './lib/uiScale';
import { effectiveFontFamily, MONO_FONT_FAMILY, MONO_FONT_VAR } from './lib/fonts';

export interface ColorFieldMeta {
  key: UiColorKey;
  label: string;
  description: string;
}

export interface ColorFieldSection {
  title: string;
  fields: ColorFieldMeta[];
}

export const UI_COLOR_SECTIONS: ColorFieldSection[] = [
  {
    title: 'SURFACES',
    fields: [
      { key: 'bg_deep', label: 'Sidebar', description: 'Project tree and left rail' },
      { key: 'bg_bar', label: 'Bars', description: 'Tab bar and status bar' },
      { key: 'bg_surface', label: 'Panels', description: 'Settings, modals, and active tabs' },
      { key: 'bg_main', label: 'Main background', description: 'Empty-state and app backdrop' },
      { key: 'border', label: 'Borders', description: 'Dividers and outlines' },
      { key: 'control_surface', label: 'Controls', description: 'Inputs and neutral buttons' },
    ],
  },
  {
    title: 'TEXT',
    fields: [
      { key: 'text_primary', label: 'Primary text', description: 'Main labels and titles' },
      { key: 'text_secondary', label: 'Secondary text', description: 'Body copy and helper text' },
      { key: 'text_muted', label: 'Muted text', description: 'Section labels and metadata' },
      { key: 'text_dim', label: 'Dim text', description: 'Hints and de-emphasized states' },
    ],
  },
  {
    title: 'INTERACTION',
    fields: [
      {
        key: 'accent_primary',
        label: 'Accent',
        description: 'Toggles, active buttons, section headers',
      },
      {
        key: 'accent_selected',
        label: 'Selected',
        description: 'Selected rows, tabs, and primary action',
      },
      { key: 'hover_bg', label: 'Hover background', description: 'Hovered rows and swatches' },
      { key: 'hover_text', label: 'Hover text', description: 'Text on hovered items' },
    ],
  },
  {
    title: 'STATUS',
    fields: [
      { key: 'status_waiting', label: 'Waiting', description: 'Waiting session indicators' },
      { key: 'status_info', label: 'Info', description: 'Shell indicators and supportive accents' },
      {
        key: 'status_favorite',
        label: 'Favorite',
        description: 'Favorites and highlighted code chips',
      },
      { key: 'status_error', label: 'Error', description: 'Delete actions and error messages' },
      {
        key: 'status_inactive',
        label: 'Inactive',
        description: 'Ended sessions and low-emphasis icons',
      },
    ],
  },
];

const HEX_COLOR_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

export type ResolvedUiColors = Record<UiColorKey, string>;

export function normalizeHexColor(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!HEX_COLOR_RE.test(trimmed)) return null;
  if (trimmed.length === 4) {
    return `#${trimmed
      .slice(1)
      .split('')
      .map((char) => `${char}${char}`)
      .join('')}`.toLowerCase();
  }
  return trimmed.toLowerCase();
}

function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const normalized = normalizeHexColor(hex);
  if (!normalized) return null;
  const digits = normalized.slice(1);
  return {
    r: Number.parseInt(digits.slice(0, 2), 16),
    g: Number.parseInt(digits.slice(2, 4), 16),
    b: Number.parseInt(digits.slice(4, 6), 16),
  };
}

function rgbToHex(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((value) => value.toString(16).padStart(2, '0')).join('')}`;
}

export function mixColors(
  foreground: string,
  background: string,
  foregroundWeight: number,
): string {
  const fg = hexToRgb(foreground);
  const bg = hexToRgb(background);
  if (!fg || !bg) return foreground;
  const weight = Math.max(0, Math.min(1, foregroundWeight));
  return rgbToHex(
    Math.round(fg.r * weight + bg.r * (1 - weight)),
    Math.round(fg.g * weight + bg.g * (1 - weight)),
    Math.round(fg.b * weight + bg.b * (1 - weight)),
  );
}

function colorWithAlpha(hex: string, alpha: number): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return `rgba(0, 0, 0, ${alpha})`;
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha})`;
}

function readableTextColor(background: string): string {
  const rgb = hexToRgb(background);
  if (!rgb) return '#f8fafc';
  const channel = (value: number) => {
    const normalized = value / 255;
    return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(rgb.r) + 0.7152 * channel(rgb.g) + 0.0722 * channel(rgb.b);
  // Below this luminance, black text has lower WCAG contrast than white does; above it,
  // the reverse holds. (contrast(white, L) == contrast(black, L) at L ≈ 0.1791.)
  return luminance > 0.1791 ? '#020617' : '#f8fafc';
}

export function resolveUiThemeColors(appearance: AppearanceConfig): ResolvedUiColors {
  const chromeTheme = CHROME_THEMES[appearance.ui_theme] ?? CHROME_THEMES.Navy;
  const resolved: ResolvedUiColors = {
    bg_deep: chromeTheme.bgDeep,
    bg_bar: chromeTheme.bgBar,
    bg_surface: chromeTheme.bgSurface,
    bg_main: chromeTheme.bgMain,
    border: chromeTheme.border,
    control_surface: chromeTheme.controlSurface,
    text_primary: chromeTheme.textPrimary,
    text_secondary: chromeTheme.textSecondary,
    text_muted: chromeTheme.textMuted,
    text_dim: chromeTheme.textDim,
    accent_primary: chromeTheme.accentPrimary,
    accent_selected: chromeTheme.accentSelected,
    hover_bg: chromeTheme.hoverBg,
    hover_text: chromeTheme.hoverText,
    status_waiting: chromeTheme.statusWaiting,
    status_info: chromeTheme.statusInfo,
    status_favorite: chromeTheme.statusFavorite,
    status_error: chromeTheme.statusError,
    status_inactive: chromeTheme.statusInactive,
  };

  for (const key of UI_COLOR_KEYS) {
    const override = normalizeHexColor(appearance.ui_colors[key]);
    if (override) resolved[key] = override;
  }

  return resolved;
}

export function applyAppearanceTheme(appearance: AppearanceConfig): void {
  const theme = resolveUiThemeColors(appearance);
  const rootStyle = document.documentElement.style;
  // `--fs-*` in global.css are `calc(<base>px * var(--ui-font-scale))`, so
  // every sized rule follows the preference with no component re-render.
  rootStyle.setProperty(MONO_FONT_VAR, MONO_FONT_FAMILY);
  rootStyle.setProperty('--ui-font-scale', String(uiFontScale(appearance.ui_font_size)));
  rootStyle.setProperty('--chrome-bg-deep', theme.bg_deep);
  rootStyle.setProperty('--chrome-bg-bar', theme.bg_bar);
  rootStyle.setProperty('--chrome-bg-surface', theme.bg_surface);
  rootStyle.setProperty('--chrome-border', theme.border);
  rootStyle.setProperty('--chrome-bg-main', theme.bg_main);
  rootStyle.setProperty('--ui-control-surface', theme.control_surface);
  rootStyle.setProperty('--ui-text-primary', theme.text_primary);
  rootStyle.setProperty('--ui-text-secondary', theme.text_secondary);
  rootStyle.setProperty('--ui-text-muted', theme.text_muted);
  rootStyle.setProperty('--ui-text-dim', theme.text_dim);
  rootStyle.setProperty('--ui-accent-primary', theme.accent_primary);
  rootStyle.setProperty('--ui-accent-selected', theme.accent_selected);
  rootStyle.setProperty('--ui-hover-bg', theme.hover_bg);
  rootStyle.setProperty('--ui-hover-text', theme.hover_text);
  rootStyle.setProperty('--ui-status-waiting', theme.status_waiting);
  // Alias, not a separate colour — four call sites reference
  // `--ui-status-warning` and need it published.
  rootStyle.setProperty('--ui-status-warning', theme.status_waiting);
  rootStyle.setProperty('--ui-status-info', theme.status_info);
  rootStyle.setProperty('--ui-status-favorite', theme.status_favorite);
  rootStyle.setProperty('--ui-status-error', theme.status_error);
  // Derived, not a theme token: "blocked on you" sits between waiting and error.
  rootStyle.setProperty(
    '--ui-status-approval',
    mixColors(theme.status_waiting, theme.status_error, 0.5),
  );
  rootStyle.setProperty('--ui-status-inactive', theme.status_inactive);
  rootStyle.setProperty('--ui-selection-bg', colorWithAlpha(theme.text_primary, 0.08));
  rootStyle.setProperty('--ui-hover-outline', `3px solid ${theme.hover_bg}`);
  rootStyle.setProperty('--ui-accent-primary-contrast', readableTextColor(theme.accent_primary));
  rootStyle.setProperty('--ui-accent-selected-contrast', readableTextColor(theme.accent_selected));
  rootStyle.setProperty('--ui-code-bg', mixColors(theme.control_surface, theme.bg_main, 0.72));
  rootStyle.setProperty('--ui-code-text', theme.status_favorite);
  rootStyle.setProperty('--ui-danger-bg', mixColors(theme.status_error, theme.bg_main, 0.18));
  rootStyle.setProperty(
    '--ui-danger-strong-bg',
    mixColors(theme.status_error, theme.bg_main, 0.36),
  );
  rootStyle.setProperty('--ui-danger-border', mixColors(theme.status_error, theme.bg_main, 0.55));
  rootStyle.setProperty('--ui-danger-text', mixColors(theme.status_error, '#ffffff', 0.45));

  document.body.style.background = theme.bg_main;
  document.body.style.color = theme.text_primary;
  document.body.style.fontFamily = effectiveFontFamily(appearance.font_family);
}
