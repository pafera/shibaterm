import { describe, expect, it } from 'vitest';
import {
  ceilingVerdict,
  heapIsGrowing,
  heapSample,
  probeWebglCeiling,
  HEAP_FRACTION_LIMIT,
} from './rendererVitals';
import { WEBGL_CONTEXT_CEILING } from './mountedTabs';

/** A canvas factory that hands out at most `limit` working contexts. */
function canvasFactory(limit: number) {
  let handed = 0;
  const lost: number[] = [];
  const make = () =>
    ({
      getContext(kind: string) {
        if (kind !== 'webgl2' && kind !== 'webgl') return null;
        if (handed >= limit) return null;
        const id = handed++;
        return {
          getExtension: (name: string) =>
            name === 'WEBGL_lose_context' ? { loseContext: () => lost.push(id) } : null,
        };
      },
    }) as unknown as HTMLCanvasElement;
  return { make, lost: () => lost };
}

describe('probeWebglCeiling', () => {
  it('counts contexts up to the point the platform refuses', () => {
    const { make } = canvasFactory(9);
    expect(probeWebglCeiling(make, 40)).toBe(9);
  });

  it('reports zero when the platform hands out nothing', () => {
    const { make } = canvasFactory(0);
    expect(probeWebglCeiling(make, 5)).toBe(0);
  });

  // The bound is not a formality. A renderer with no ceiling would otherwise
  // allocate until the process died, which is worse than an unmeasured number.
  it('stops at the attempt bound rather than allocating forever', () => {
    const { make } = canvasFactory(Number.MAX_SAFE_INTEGER);
    expect(probeWebglCeiling(make, 6)).toBe(6);
  });

  // Leaking the contexts would cause the very failure the probe detects.
  it('releases every context it took', () => {
    const { make, lost } = canvasFactory(4);
    probeWebglCeiling(make, 20);
    expect(lost()).toEqual([0, 1, 2, 3]);
  });

  // `getContext` is specified to return null when it cannot supply a context,
  // but engines throw instead — jsdom does, and a WKWebView under allocation
  // pressure is exactly where a throw is plausible. Both mean "no context", and
  // a throw escaping would take out the sampler that called the probe.
  it('treats a throwing getContext as the platform refusing', () => {
    let handed = 0;
    const make = () =>
      ({
        getContext: () => {
          if (handed++ < 2) return { getExtension: () => null };
          throw new Error('Not implemented');
        },
      }) as unknown as HTMLCanvasElement;
    expect(probeWebglCeiling(make, 20)).toBe(2);
  });

  // An engine can refuse webgl2 and honour webgl, so one failure must not end
  // the attempt.
  it('falls back to webgl when webgl2 is refused', () => {
    let handed = 0;
    const make = () =>
      ({
        getContext: (kind: string) => {
          if (kind === 'webgl2') throw new Error('no webgl2');
          if (handed++ >= 3) return null;
          return { getExtension: () => null };
        },
      }) as unknown as HTMLCanvasElement;
    expect(probeWebglCeiling(make, 20)).toBe(3);
  });

  it('still returns a measurement when a context refuses to be released', () => {
    let handed = 0;
    const make = () =>
      ({
        getContext: () =>
          handed++ < 3
            ? {
                getExtension: () => {
                  throw new Error('no');
                },
              }
            : null,
      }) as unknown as HTMLCanvasElement;
    expect(probeWebglCeiling(make, 20)).toBe(3);
  });
});

describe('ceilingVerdict', () => {
  it('is safe when the platform holds at least what the caps assume', () => {
    expect(ceilingVerdict(16, 16).safe).toBe(true);
    expect(ceilingVerdict(32, 16).safe).toBe(true);
  });

  // Headroom is the intended state, so measuring more is not a finding.
  it('says nothing alarming about extra headroom', () => {
    expect(ceilingVerdict(40, 16).message).not.toMatch(/BELOW/);
  });

  it('fails, and names the consequence, when the platform holds fewer', () => {
    const v = ceilingVerdict(8, 16);
    expect(v.safe).toBe(false);
    expect(v.message).toMatch(/BELOW/);
    expect(v.message).toMatch(/blank/);
  });

  it('defaults to the ceiling the caps are actually sized against', () => {
    expect(ceilingVerdict(WEBGL_CONTEXT_CEILING).safe).toBe(true);
    expect(ceilingVerdict(WEBGL_CONTEXT_CEILING - 1).safe).toBe(false);
  });
});

describe('heapSample', () => {
  const perf = (memory: unknown) => ({ memory }) as unknown as Performance;

  it('reads a heap fraction where the engine exposes one', () => {
    const s = heapSample(perf({ usedJSHeapSize: 250, jsHeapSizeLimit: 1000 }));
    expect(s).toEqual({ usedBytes: 250, limitBytes: 1000, fraction: 0.25 });
  });

  // Null, never zero: a zero renders as "using no memory", which is the kind of
  // unmeasured number wearing a measurement's clothes this module exists to
  // stop producing.
  it('reports null rather than zero where the engine exposes nothing', () => {
    expect(heapSample(perf(undefined))).toBeNull();
  });

  it('rejects a reading that is not two finite numbers', () => {
    expect(heapSample(perf({ usedJSHeapSize: 'lots', jsHeapSizeLimit: 1000 }))).toBeNull();
    expect(heapSample(perf({ usedJSHeapSize: 1, jsHeapSizeLimit: 0 }))).toBeNull();
    expect(heapSample(perf({ usedJSHeapSize: NaN, jsHeapSizeLimit: 1000 }))).toBeNull();
  });
});

describe('heapIsGrowing', () => {
  it('has no opinion without samples', () => {
    expect(heapIsGrowing([])).toBe(false);
  });

  it('fires on a reading over the limit whatever the shape of the series', () => {
    expect(heapIsGrowing([HEAP_FRACTION_LIMIT + 0.01])).toBe(true);
    expect(heapIsGrowing([0.9, 0.2, HEAP_FRACTION_LIMIT + 0.05])).toBe(true);
  });

  // A heavy session legitimately uses memory; one high sample is not a leak.
  it('does not fire on a single high-but-under-limit reading', () => {
    expect(heapIsGrowing([HEAP_FRACTION_LIMIT - 0.01])).toBe(false);
  });

  // The multi-day failure is a floor that never comes back down.
  it('fires on a floor that only ever rises', () => {
    expect(heapIsGrowing([0.1, 0.2, 0.3, 0.4])).toBe(true);
  });

  // A series that rises and falls is a garbage collector doing its job.
  it('does not fire on a sawtooth', () => {
    expect(heapIsGrowing([0.1, 0.3, 0.2, 0.4, 0.25])).toBe(false);
  });

  it('needs a middle before it calls anything a trend', () => {
    expect(heapIsGrowing([0.1, 0.2])).toBe(false);
  });
});
