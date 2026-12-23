import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

const logDiagnostic = vi.fn();
vi.mock('../lib/diagnosticLog', () => ({
  logDiagnostic: (...args: unknown[]) => logDiagnostic(...args),
}));

import { useSoakVitals } from './useSoakVitals';

/**
 * The gate is the whole test.
 *
 * The probe this hook loads allocates WebGL contexts until the platform
 * refuses, which is exactly the state that makes background panes render
 * blank-black — the production failure the probe exists to detect. Running it
 * on a path a user is on would cause the bug rather than measure it, so
 * "does nothing when off" is not a tidiness assertion, it is the safety one.
 *
 * The clock is faked with `shouldAdvanceTime`, which is what lets both halves
 * work at once. The hook reaches its probe through a dynamic `import()`, whose
 * resolution needs the real event loop to turn; a plain `useFakeTimers()`
 * freezes that and the import never settles. `shouldAdvanceTime` keeps real
 * time moving so `waitFor` can poll, while still letting a test jump the
 * sampling interval forward instead of waiting a literal minute for it.
 */

/** Wait for the dynamically imported probe to have logged its first line. */
const probeLoaded = () =>
  waitFor(() => expect(logDiagnostic.mock.calls.some(([e]) => e === 'soak.heap')).toBe(true));

beforeEach(() => {
  logDiagnostic.mockReset();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  // jsdom's `getContext` throws "Not implemented", which is one of the two
  // shapes the probe has to treat as "no context available" — the other being a
  // null return. Stubbing it to return null here exercises the null shape and,
  // as a side effect, stops jsdom narrating the throw through its virtual
  // console on every attempt, which otherwise buries the rest of the suite.
  //
  // The throwing shape is covered directly in `rendererVitals.test.ts`, where a
  // fake canvas can raise on demand without jsdom in the way.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useSoakVitals', () => {
  it('does nothing at all when the build did not ask to be soaked', async () => {
    renderHook(() => useSoakVitals(false));
    await vi.advanceTimersByTimeAsync(120_000);
    expect(logDiagnostic).not.toHaveBeenCalled();
  });

  it('measures the ceiling once and then samples the heap on a timer', async () => {
    renderHook(() => useSoakVitals(true));
    await probeLoaded();

    expect(logDiagnostic.mock.calls.some(([e]) => e === 'soak.ceiling')).toBe(true);
    const ceilingCalls = () => logDiagnostic.mock.calls.filter(([e]) => e === 'soak.ceiling');
    const heapCalls = () => logDiagnostic.mock.calls.filter(([e]) => e === 'soak.heap');

    // One immediate heap sample rides along with the ceiling measurement, so a
    // run shorter than the interval still records something.
    expect(heapCalls().length).toBe(1);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(heapCalls().length).toBe(2);

    // The ceiling is a property of the platform, not of the moment. Re-probing
    // it would measure what the app has left rather than what it started with.
    expect(ceilingCalls().length).toBe(1);
  });

  // jsdom exposes no `performance.memory`, which is the same situation a
  // WKWebView that drops the API would present. The run must record that it
  // could not read a heap rather than logging nothing, because a soak that
  // silently logged nothing looks exactly like one that found nothing wrong.
  it('records an unavailable heap rather than skipping the sample', async () => {
    renderHook(() => useSoakVitals(true));
    await probeLoaded();

    const [, payload] = logDiagnostic.mock.calls.find(([e]) => e === 'soak.heap') as [
      string,
      { available: boolean },
    ];
    expect(payload.available).toBe(false);
  });

  it('stops sampling when the component goes away', async () => {
    const { unmount } = renderHook(() => useSoakVitals(true));
    await probeLoaded();
    const before = logDiagnostic.mock.calls.length;

    unmount();
    await vi.advanceTimersByTimeAsync(300_000);

    expect(logDiagnostic.mock.calls.length).toBe(before);
  });

  // The dynamic import resolves on a microtask, so an unmount can land first.
  // Without the cancellation flag the timer would be installed after cleanup
  // ran and would never be cleared.
  it('installs no timer when unmounted before the probe finishes loading', async () => {
    const { unmount } = renderHook(() => useSoakVitals(true));
    unmount();

    await vi.advanceTimersByTimeAsync(300_000);
    expect(logDiagnostic.mock.calls.filter(([e]) => e === 'soak.heap').length).toBe(0);
  });
});
