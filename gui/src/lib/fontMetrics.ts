import { logDiagnostic } from './diagnosticLog';

/** The slice of the `TextMetrics` font-box API xterm.js sizes its cells from. */
type FontBoxMetrics = Pick<
  TextMetrics,
  'width' | 'fontBoundingBoxAscent' | 'fontBoundingBoxDescent'
>;

/** Measure `W` with a 2D canvas context, or `null` where there is none (jsdom). */
function measureW(): FontBoxMetrics | null {
  try {
    const ctx =
      typeof OffscreenCanvas !== 'undefined'
        ? new OffscreenCanvas(1, 1).getContext('2d')
        : document.createElement('canvas').getContext('2d');
    if (!ctx) return null;
    ctx.font = '13px monospace';
    return ctx.measureText('W');
  } catch {
    return null;
  }
}

/**
 * Hide the font-box metrics from xterm.js when this engine reports them as
 * zero, so its cell sizing falls back to measuring a DOM element.
 *
 * xterm 5.5 takes the canvas strategy whenever `fontBoundingBoxAscent` and
 * `fontBoundingBoxDescent` exist on `TextMetrics`, and sizes a row as their
 * sum. WebKitGTK 2.52 exposes both but returns 0, so every cell is 0×0, the
 * screen lays out at 0×0 and no renderer paints — output arrives and is
 * parsed, but the pane stays blank. Removing the getters is xterm's own
 * "metrics not supported" signal, which selects the DOM strategy.
 *
 * Run before the first `Terminal` is constructed. Returns whether the fallback was applied.
 */
export function hideZeroFontBoxMetrics(
  measure: () => FontBoxMetrics | null = measureW,
  proto: object | undefined = typeof TextMetrics === 'undefined'
    ? undefined
    : TextMetrics.prototype,
): boolean {
  const m = measure();
  if (!m || !proto) return false;
  // Absent already means xterm falls back on its own; a positive height means
  // the canvas strategy works.
  if (!('fontBoundingBoxAscent' in m) || !('fontBoundingBoxDescent' in m)) return false;
  if (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent > 0) return false;
  Reflect.deleteProperty(proto, 'fontBoundingBoxAscent');
  Reflect.deleteProperty(proto, 'fontBoundingBoxDescent');
  logDiagnostic('font_box_metrics_zero', { width: m.width });
  return true;
}

/** The text-drawing slice of a 2D context that the baseline fix wraps. */
type TextDrawingContext = Pick<
  CanvasRenderingContext2D,
  'font' | 'textBaseline' | 'fillText' | 'strokeText'
>;

/**
 * The engine's own `fillText`, captured before {@link liftCollapsedTextBaseline}
 * wraps it: the per-font probe runs from inside the wrapper, and drawing
 * through the wrapper would ask for that same font's probe again.
 */
const nativeFillText =
  typeof CanvasRenderingContext2D === 'undefined'
    ? undefined
    : CanvasRenderingContext2D.prototype.fillText;

/**
 * Lowest inked row of `pg` drawn in `font` at y=50 with `baseline`, or `null`
 * where there is no canvas (jsdom).
 */
function inkBottom(font: string, baseline: CanvasTextBaseline): number | null {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 40;
    canvas.height = 100;
    const ctx = canvas.getContext('2d');
    if (!ctx || !nativeFillText) return null;
    ctx.font = font;
    ctx.textBaseline = baseline;
    nativeFillText.call(ctx, 'pg', 2, 50);
    const alpha = ctx.getImageData(0, 0, 40, 100).data;
    for (let y = 99; y >= 0; y--) {
      for (let x = 0; x < 40; x++) if (alpha[(y * 40 + x) * 4 + 3] > 0) return y;
    }
    return null;
  } catch {
    return null;
  }
}

/** Whether `'ideographic'` draws `font` exactly where `'alphabetic'` does. */
function probeCollapsedBaseline(font: string): boolean {
  const alphabetic = inkBottom(font, 'alphabetic');
  return alphabetic !== null && alphabetic === inkBottom(font, 'ideographic');
}

/**
 * Pixels from the alphabetic baseline to the bottom of the line box for a CSS
 * `font`, measured in the DOM (which, unlike the canvas, knows the descent).
 * 0 where there is no layout.
 */
function measureDescent(font: string): number {
  const line = document.createElement('span');
  line.style.cssText = 'position:absolute;visibility:hidden;white-space:pre;line-height:normal';
  line.style.font = font;
  line.textContent = 'x';
  const baseline = document.createElement('span');
  baseline.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
  line.appendChild(baseline);
  document.body.appendChild(line);
  const descent = line.getBoundingClientRect().bottom - baseline.getBoundingClientRect().bottom;
  line.remove();
  return Math.max(0, descent);
}

/**
 * Lift text drawn with a bottom-anchored baseline by the font's descent, in
 * each font this engine draws on the alphabetic baseline whatever
 * `textBaseline` says.
 *
 * WebKitGTK 2.52 — the same engine whose font-box metrics are zero — ignores
 * `textBaseline` for the generic `monospace` family but honours it for a named
 * one such as `"Adwaita Mono", monospace`. xterm's glyph atlas draws with
 * `'ideographic'` at the bottom of the cell, so on the alphabetic baseline
 * every descender (`y`, `p`, `g`) falls below the cell and is clipped; lifting
 * a font the engine already places correctly clips the tops instead. So the
 * wrapper is installed only where `monospace` collapses, and each font is
 * probed by drawing it before it is lifted.
 *
 * Returns whether the correction was installed.
 */
export function liftCollapsedTextBaseline(
  collapsed: (font: string) => boolean = probeCollapsedBaseline,
  protos: TextDrawingContext[] = [
    typeof CanvasRenderingContext2D === 'undefined'
      ? undefined
      : CanvasRenderingContext2D.prototype,
    typeof OffscreenCanvasRenderingContext2D === 'undefined'
      ? undefined
      : OffscreenCanvasRenderingContext2D.prototype,
  ].filter((p): p is CanvasRenderingContext2D => p !== undefined),
  descentOf: (font: string) => number = measureDescent,
): boolean {
  if (protos.length === 0 || !collapsed('20px monospace')) return false;
  // Per CSS font: its descent where its baseline collapses, else 0.
  const lifts = new Map<string, number>();
  const lift = (ctx: TextDrawingContext, y: number): number => {
    if (ctx.textBaseline !== 'ideographic' && ctx.textBaseline !== 'bottom') return y;
    let amount = lifts.get(ctx.font);
    if (amount === undefined) {
      amount = collapsed(ctx.font) ? descentOf(ctx.font) : 0;
      lifts.set(ctx.font, amount);
    }
    return y - amount;
  };
  for (const proto of protos) {
    const { fillText, strokeText } = proto;
    proto.fillText = function (text, x, y, maxWidth) {
      // An explicit `undefined` maxWidth is NaN to the engine, which draws nothing.
      if (maxWidth === undefined) fillText.call(this, text, x, lift(this, y));
      else fillText.call(this, text, x, lift(this, y), maxWidth);
    };
    proto.strokeText = function (text, x, y, maxWidth) {
      if (maxWidth === undefined) strokeText.call(this, text, x, lift(this, y));
      else strokeText.call(this, text, x, lift(this, y), maxWidth);
    };
  }
  logDiagnostic('canvas_text_baseline_ignored');
  return true;
}

let checked = false;

/** {@link hideZeroFontBoxMetrics} and {@link liftCollapsedTextBaseline}, once per page. */
export function ensureUsableFontMetrics(): void {
  if (checked) return;
  checked = true;
  hideZeroFontBoxMetrics();
  liftCollapsedTextBaseline();
}
