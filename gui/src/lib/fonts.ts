/**
 * The monospace face list the chrome renders in, and what a bare `monospace`
 * in the user's font setting resolves to.
 *
 * Named faces come first and the generic `monospace` is only the last resort, on purpose.
 * WebKitGTK on Linux reports zero metrics for a generic family, so an inline box set in one
 * gets a 0px content area: a padded pill paints as its padding alone with the text spilling
 * out of it. The same face named explicitly measures normally.
 *
 * CSS reads this as `var(--ui-mono)`, published by `applyAppearanceTheme`;
 * `fonts.test.ts` fails on a stylesheet that names `monospace` directly.
 */
export const MONO_FONT_FAMILY =
  "'SF Mono', Menlo, Monaco, 'Cascadia Mono', Consolas, 'JetBrains Mono', " +
  "'Adwaita Mono', 'DejaVu Sans Mono', 'Ubuntu Mono', 'Liberation Mono', 'Courier New', monospace";

/** The custom property stylesheets use for the monospace face list. */
export const MONO_FONT_VAR = '--ui-mono';

/**
 * The family to render for the user's `font_family` setting: the setting
 * itself, unless it is the bare generic `monospace` (the default), which is
 * replaced by {@link MONO_FONT_FAMILY}. Stored config is left as written.
 */
export function effectiveFontFamily(family: string): string {
  return family.trim().toLowerCase() === 'monospace' ? MONO_FONT_FAMILY : family;
}
