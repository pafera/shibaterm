import { WEBGL_CONTEXT_CEILING } from './mountedTabs';

/**
 * Measures the two renderer limits this app is actually bounded by, instead
 * of trusting numbers measured once.
 *
 * Both production failures here are WKWebView limits: WebGL contexts evicted
 * past a platform ceiling (blank-black background tabs), and the WebContent
 * process memory-killed over multi-day uptime (blank window). Both are capped
 * by constants (`WEBGL_CONTEXT_CEILING`, `MAX_MOUNTED_TERMINALS`,
 * `MAX_SCROLLBACK_LINES`, `MAX_BUFFERED_BYTES_PER_TAB`) that came from a
 * single observation and nothing re-observes — a macOS update can move the
 * ceiling without this codebase changing, and the first sign would be a user
 * reporting black tabs again.
 *
 * No WKWebView WebDriver exists for CI, so `scripts/soak.sh` runs this probe
 * on a developer's machine instead; everything here is pure so the rules stay
 * unit-tested even where the measurement can't be.
 *
 * Deliberately no sampling loop or timer: this module answers "what is the
 * limit" and "is this sample close to it"; deciding when to ask is the
 * caller's, so a probe that allocates twenty WebGL contexts never runs on a
 * path a user is on.
 */

/**
 * The most WebGL contexts this renderer will hold at once.
 *
 * Allocates contexts until one comes back null, counting successes. The
 * caller supplies the canvas factory so this is testable without a DOM and
 * can't accidentally attach to a canvas the app is using.
 *
 * `attempts` bounds the loop rather than trusting the browser to refuse — a
 * renderer with no ceiling would otherwise allocate until the process died.
 * A result equal to `attempts` means "at least this many", not "exactly this
 * many"; [`ceilingVerdict`] treats it that way.
 *
 * Every context is released before returning — losing them is the failure
 * this module exists to detect.
 */
export function probeWebglCeiling(
  createCanvas: () => HTMLCanvasElement,
  attempts: number = WEBGL_CONTEXT_CEILING * 2,
): number {
  const held: WebGLRenderingContext[] = [];
  try {
    for (let i = 0; i < attempts; i++) {
      const gl = acquire(createCanvas());
      if (gl === null) break;
      held.push(gl);
    }
    return held.length;
  } finally {
    // WEBGL_lose_context is the only way to release before GC, which can't
    // be relied on here.
    for (const gl of held) {
      try {
        gl.getExtension('WEBGL_lose_context')?.loseContext();
      } catch {
        // Platform reclaims with the canvas if this fails; don't lose the measurement.
      }
    }
  }
}

/**
 * One context, or `null` if this canvas will not give one.
 *
 * `getContext` is specified to return null on failure, but an engine may
 * throw instead (jsdom does, and so might a pressured WKWebView). Both mean
 * the same thing here — an escaped throw would take out the whole sampler.
 */
function acquire(canvas: HTMLCanvasElement): WebGLRenderingContext | null {
  for (const kind of ['webgl2', 'webgl'] as const) {
    try {
      const gl = canvas.getContext(kind) as WebGLRenderingContext | null;
      if (gl !== null) return gl;
    } catch {
      // Not available; next kind still worth trying (webgl2 refused, webgl honoured).
    }
  }
  return null;
}

/** What a ceiling measurement means for the caps that were sized against it. */
export interface CeilingVerdict {
  measured: number;
  assumed: number;
  /** True when the caps in `mountedTabs.ts` / `splitPanes.ts` still hold. */
  safe: boolean;
  /** One sentence, ready for a log line or a failing script's stderr. */
  message: string;
}

/**
 * Compare a measured ceiling against the one the code assumes.
 *
 * Safe means measured >= assumed. Measuring more is fine — the caps are
 * deliberately conservative — so the only failure is a platform holding
 * fewer contexts than `WEBGL_CONTEXT_CEILING` claims, the exact regression
 * that produced blank tabs the first time.
 */
export function ceilingVerdict(
  measured: number,
  assumed: number = WEBGL_CONTEXT_CEILING,
): CeilingVerdict {
  const safe = measured >= assumed;
  return {
    measured,
    assumed,
    safe,
    message: safe
      ? `WebGL ceiling measured at ${measured}, at or above the ${assumed} the caps assume.`
      : `WebGL ceiling measured at ${measured}, BELOW the ${assumed} that MAX_MOUNTED_TERMINALS ` +
        `and the split-pane cap are sized against. Background panes will render blank.`,
  };
}

/** A renderer heap reading, or `null` where the engine does not expose one. */
export interface HeapSample {
  usedBytes: number;
  limitBytes: number;
  /** `usedBytes / limitBytes`, 0–1. */
  fraction: number;
}

/**
 * Read the renderer's JS heap, defensively.
 *
 * `performance.memory` is non-standard, absent outside Chromium-family
 * engines (including the jsdom these tests run in). Absent is `null`, not
 * zero — a zero would read as "using no memory".
 *
 * JS heap only: the WebContent kill this is a proxy for also counts xterm's
 * canvas/WebGL allocations, which no web API exposes — a rising fraction is
 * evidence, a flat one is not an all-clear.
 */
export function heapSample(perf: Performance = performance): HeapSample | null {
  const memory = (perf as Performance & { memory?: Record<string, number> }).memory;
  if (memory === undefined) return null;
  const usedBytes = memory.usedJSHeapSize;
  const limitBytes = memory.jsHeapSizeLimit;
  if (
    typeof usedBytes !== 'number' ||
    typeof limitBytes !== 'number' ||
    !Number.isFinite(usedBytes) ||
    !Number.isFinite(limitBytes) ||
    limitBytes <= 0
  ) {
    return null;
  }
  return { usedBytes, limitBytes, fraction: usedBytes / limitBytes };
}

/**
 * Fraction of the heap limit past which a soak run is treated as failing.
 *
 * 0.8, not nearer 1.0: the JS heap excludes canvas/WebGL allocations that the
 * WebContent kill also counts, so the process is always closer to its real
 * limit than this figure says.
 */
export const HEAP_FRACTION_LIMIT = 0.8;

/**
 * Whether a series of heap samples is trending toward the limit.
 *
 * True if the last sample exceeds [`HEAP_FRACTION_LIMIT`], **or** the series
 * rose monotonically across every sample. A single high reading isn't a
 * leak; a floor that never comes back down is what the multi-day failure
 * looks like, which the monotonic arm catches.
 *
 * Fewer than three samples is `false` — a trend needs a middle.
 */
export function heapIsGrowing(fractions: number[]): boolean {
  if (fractions.length === 0) return false;
  const last = fractions[fractions.length - 1];
  if (last > HEAP_FRACTION_LIMIT) return true;
  if (fractions.length < 3) return false;
  return fractions.every((f, i) => i === 0 || f > fractions[i - 1]);
}
