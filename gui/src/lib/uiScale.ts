/**
 * UI font scaling: one number, published to CSS. The `--fs-*` tokens
 * (`calc(<base>px * var(--ui-font-scale))`) apply this in the stylesheet, so
 * no JS-side per-element scaling helper belongs here — canvas/xterm sizing
 * comes from the *terminal* font, not this one.
 */

// Every hardcoded `fontSize: N` in components is authored against this base
// (matches DEFAULT_APPEARANCE.ui_font_size); scaling is proportional to it.
export const UI_FONT_BASELINE = 13;

/**
 * The multiplier published to CSS as `--ui-font-scale`. Not rounded — CSS
 * resolves sub-pixel sizes itself, and rounding per step would make the
 * scale non-uniform across the token set.
 */
export function uiFontScale(uiFontSize: number): number {
  if (!Number.isFinite(uiFontSize) || uiFontSize <= 0) return 1;
  return uiFontSize / UI_FONT_BASELINE;
}
