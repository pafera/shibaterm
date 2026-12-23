import { useEffect } from 'react';
import { logDiagnostic } from '../lib/diagnosticLog';

/**
 * Emit renderer vitals into the session log, for a soak run only.
 *
 * Gated on `__SHIBATERM_SOAK__` (build-time constant from `vite.config.ts`,
 * `false` when `SHIBATERM_SOAK` is unset). `rendererVitals` is reached via a
 * dynamic `import()` inside the guard, not a top-level one: a static import
 * shipped the ceiling probe's `WEBGL_lose_context` call in every build
 * regardless of the flag. Dynamic import makes it its own chunk, fetched
 * only when the flag is on — the guarantee is that a normal launch never
 * *executes* it, which matters because the probe allocates WebGL contexts
 * until the platform refuses (the same state that blanks background panes).
 * `enabled` is a parameter for tests, so the chunk isn't eliminated from
 * disk — only unreached at runtime.
 *
 * `define`, not an env-prefix, since this needs exactly one variable (see
 * `vite.config.ts`).
 *
 * The heap figure is the *JS* heap only — excludes canvas/WebGL allocations — so it's evidence
 * of growth, never an all-clear; see `rendererVitals`.
 */

/** Gap between heap samples during a soak. */
const SAMPLE_INTERVAL_MS = 60_000;

/** Build-time flag injected by `vite.config.ts`; only this file reads it. */
declare const __SHIBATERM_SOAK__: boolean;

/**
 * Whether this build asked to be soaked. A function, not a bare read, so
 * tests can drive the hook without the constant being defined.
 */
export function soakEnabled(): boolean {
  return typeof __SHIBATERM_SOAK__ !== 'undefined' && __SHIBATERM_SOAK__;
}

export function useSoakVitals(enabled: boolean = soakEnabled()): void {
  useEffect(() => {
    if (!enabled) return;

    let timer: ReturnType<typeof setInterval> | undefined;
    let cancelled = false;

    void import('../lib/rendererVitals').then(
      ({ ceilingVerdict, heapSample, probeWebglCeiling }) => {
        if (cancelled) return;

        // Once, at startup, before the app takes contexts of its own — a
        // later probe would measure what's left, not the platform's limit.
        logDiagnostic('soak.ceiling', {
          ...ceilingVerdict(probeWebglCeiling(() => document.createElement('canvas'))),
        });

        const sample = () => {
          const heap = heapSample();
          logDiagnostic(
            'soak.heap',
            heap === null
              ? // Recorded, not skipped: silent-nothing is indistinguishable
                // from all-clear.
                { available: false }
              : {
                  available: true,
                  usedBytes: heap.usedBytes,
                  limitBytes: heap.limitBytes,
                  fraction: Number(heap.fraction.toFixed(4)),
                },
          );
        };
        sample();
        timer = setInterval(sample, SAMPLE_INTERVAL_MS);
      },
    );

    return () => {
      cancelled = true;
      if (timer !== undefined) clearInterval(timer);
    };
  }, [enabled]);
}
