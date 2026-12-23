import { describe, it, expect, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => {}) }));

import { hideZeroFontBoxMetrics, liftCollapsedTextBaseline } from './fontMetrics';

/** A prototype shaped like `TextMetrics.prototype`: the metrics are configurable getters. */
function fakeProto(): object {
  const proto = {};
  for (const key of ['fontBoundingBoxAscent', 'fontBoundingBoxDescent']) {
    Object.defineProperty(proto, key, { get: () => 0, configurable: true });
  }
  return proto;
}

const metrics = (ascent: number, descent: number) => ({
  width: 9,
  fontBoundingBoxAscent: ascent,
  fontBoundingBoxDescent: descent,
});

describe('hideZeroFontBoxMetrics', () => {
  it('removes zero font-box metrics so xterm measures cells from the DOM', () => {
    // WebKitGTK 2.52: width is right, ascent + descent is 0, every cell 0×0.
    const proto = fakeProto();
    expect(hideZeroFontBoxMetrics(() => metrics(0, 0), proto)).toBe(true);
    // xterm's own support check is `'fontBoundingBoxAscent' in metrics`.
    expect('fontBoundingBoxAscent' in proto).toBe(false);
    expect('fontBoundingBoxDescent' in proto).toBe(false);
  });

  it('leaves working metrics alone', () => {
    const proto = fakeProto();
    expect(hideZeroFontBoxMetrics(() => metrics(12, 3), proto)).toBe(false);
    expect('fontBoundingBoxAscent' in proto).toBe(true);
  });

  it('does nothing where the metrics are absent or there is no canvas', () => {
    const proto = fakeProto();
    expect(hideZeroFontBoxMetrics(() => ({ width: 9 }) as never, proto)).toBe(false);
    expect(hideZeroFontBoxMetrics(() => null, proto)).toBe(false);
    expect('fontBoundingBoxAscent' in proto).toBe(true);
  });
});

/** A context prototype that records the `y` each text draw lands on. */
function fakeContext(baseline: CanvasTextBaseline) {
  const drawn: number[] = [];
  const ctx = {
    font: '26px monospace',
    textBaseline: baseline,
    fillText: (_text: string, _x: number, y: number) => void drawn.push(y),
    strokeText: (_text: string, _x: number, y: number) => void drawn.push(y),
  };
  return { ctx, drawn };
}

describe('liftCollapsedTextBaseline', () => {
  it('lifts bottom-anchored text by the descent where every baseline draws as alphabetic', () => {
    // WebKitGTK 2.52: xterm's 'ideographic' glyphs land on the alphabetic
    // baseline at the cell bottom, so descenders fall out of the cell.
    const { ctx, drawn } = fakeContext('ideographic');
    const descentOf = vi.fn(() => 6);
    expect(liftCollapsedTextBaseline(() => true, [ctx], descentOf)).toBe(true);
    ctx.fillText('y', 0, 30);
    ctx.strokeText('p', 0, 30);
    expect(drawn).toEqual([24, 24]);
    // Measured once per font, not once per glyph.
    expect(descentOf).toHaveBeenCalledTimes(1);
  });

  it('leaves other baselines where they were drawn', () => {
    const { ctx, drawn } = fakeContext('alphabetic');
    liftCollapsedTextBaseline(
      () => true,
      [ctx],
      () => 6,
    );
    ctx.fillText('y', 0, 30);
    expect(drawn).toEqual([30]);
  });

  it('leaves a font alone when the engine honours its baseline', () => {
    // WebKitGTK 2.52 collapses only generic `monospace`; a named family such
    // as Adwaita Mono already sits on the ideographic baseline, and lifting
    // it again clips the tops of its glyphs.
    const { ctx, drawn } = fakeContext('ideographic');
    ctx.font = '26px "Adwaita Mono", monospace';
    const collapsed = vi.fn((font: string) => font.endsWith('px monospace'));
    expect(liftCollapsedTextBaseline(collapsed, [ctx], () => 6)).toBe(true);
    ctx.fillText('T', 0, 30);
    ctx.fillText('f', 0, 30);
    expect(drawn).toEqual([30, 30]);
    // Probed once per font, not once per glyph: the gate plus this font.
    expect(collapsed).toHaveBeenCalledTimes(2);
  });

  it('does nothing on an engine that honours textBaseline', () => {
    const { ctx, drawn } = fakeContext('ideographic');
    expect(
      liftCollapsedTextBaseline(
        () => false,
        [ctx],
        () => 6,
      ),
    ).toBe(false);
    ctx.fillText('y', 0, 30);
    expect(drawn).toEqual([30]);
  });
});
