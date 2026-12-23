import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn().mockResolvedValue([]) }));

import { useHistorySearch } from './useHistorySearch';
import { TRANSCRIPT_SEARCH_MIN_QUERY_LEN } from '../lib/runtimeConstants';

// Backspacing below the minimum query length produces no request, and the
// null-request branch used to return before flipping `searching` back off —
// the spinner then never clears until a new, long-enough query lands.
describe('useHistorySearch searching flag', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('clears searching once the query drops below the minimum length', async () => {
    const longEnough = 'x'.repeat(TRANSCRIPT_SEARCH_MIN_QUERY_LEN);
    const { result, rerender } = renderHook(({ query }) => useHistorySearch(query, true, 20), {
      initialProps: { query: longEnough },
    });

    // Debounce hasn't fired yet — `searching` is true with a request in flight.
    expect(result.current.searching).toBe(true);

    // Backspace below the minimum before the debounced search ever resolves.
    rerender({ query: 'x' });
    await vi.advanceTimersByTimeAsync(500);

    expect(result.current.searching).toBe(false);
  });
});
