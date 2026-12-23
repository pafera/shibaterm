import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));
vi.mock('../lib/appWindow', () => ({ isMainWindow: () => true }));

import { useTabOrderPersistence } from './useTabOrderPersistence';

/**
 * `save_tab_order` is a full replace: it NULLs every stored `tab_position`
 * before writing the list it is handed. That makes "who calls it" a
 * correctness property, not a style one — `useTabOrderPersistence` gates on
 * `isMainWindow()` because a secondary window's tab set is different and never
 * restored, so a write from one wipes the layout the main window is showing,
 * invisibly, until the next launch.
 *
 * `TabBar` used to debounce a second write of its own from `onDragEnd`, with
 * neither that gate nor the restore gate. Deleting it fixed the bug; this is
 * what keeps a third writer from reintroducing it, since a duplicate here is
 * correct-looking code whose damage only appears in another window on another
 * day.
 */

// Read as text rather than imported: this asserts something about the *source*,
// and `import.meta.glob` is what makes that work without Node's `fs` types.
const sources = import.meta.glob('../**/*.{ts,tsx}', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

const callers = Object.entries(sources)
  .filter(([path]) => !path.includes('.test.'))
  .filter(([, text]) => /invoke\(\s*['"]save_tab_order['"]/.test(text))
  .map(([path]) => path);

describe('save_tab_order has one writer', () => {
  it('is invoked only by useTabOrderPersistence', () => {
    expect(callers).toEqual(['./useTabOrderPersistence.ts']);
  });
});

/**
 * The write is what makes an order persisted, not the intent to write it.
 * Marking the dedup guard before the IPC landed meant a rejected call left the
 * hook claiming a layout that was never stored: the guard then skipped the very
 * next write of that same order, and the loss surfaced a launch later as a tab
 * strip in the wrong order.
 */
describe('an order counts as persisted only once its write lands', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    invokeMock.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /**
   * Mount with the restore gate open, re-render for each tab set, and let the
   * debounce fire between them. Each entry is a *new* array, which is what a
   * store update looks like — so the effect re-runs and the dedup guard is the
   * only thing deciding whether a second write goes out.
   */
  async function persist(sets: number[][]) {
    const { rerender, result } = renderHook(({ ids }) => useTabOrderPersistence(ids), {
      initialProps: { ids: [] as number[] },
    });
    act(() => result.current.openGate());
    for (const ids of sets) {
      rerender({ ids: [...ids] });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(PAST_THE_DEBOUNCE_MS);
      });
    }
  }

  const PAST_THE_DEBOUNCE_MS = 600;
  // Filtered by command: a rejected write is reported through `logRejection`,
  // which is an `invoke` of its own.
  const written = () =>
    invokeMock.mock.calls
      .filter(([cmd]) => cmd === 'save_tab_order')
      .map(([, args]) => (args as { positions: [number, number][] }).positions);

  it('writes an unchanged order only once', async () => {
    invokeMock.mockResolvedValue(undefined);
    await persist([
      [1, 2],
      [1, 2],
    ]);
    expect(written()).toEqual([
      [
        [1, 0],
        [2, 1],
      ],
    ]);
  });

  it('writes it again when the first attempt was rejected', async () => {
    invokeMock.mockRejectedValueOnce(new Error('database is locked')).mockResolvedValue(undefined);
    await persist([
      [1, 2],
      [1, 2],
    ]);
    expect(written()).toHaveLength(2);
    expect(written()[1]).toEqual([
      [1, 0],
      [2, 1],
    ]);
  });
});
