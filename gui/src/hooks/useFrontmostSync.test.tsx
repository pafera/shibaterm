import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));

import { useFrontmostSync } from './useAppChrome';
import { useUiStore } from '../stores/ui';

/**
 * `onScreenSessionIds` is unit-tested in ../lib/splitPanes.test.ts. What is
 * only observable through the hook is *when* it sends: the empty report on
 * blur, which is what starts every session's unattended clock in the reaper,
 * and the dedupe that keeps this off the per-tick IPC path — the selector
 * recomputes on unrelated store writes, so without it this would be a call per
 * monitor tick per window.
 */

function focusCalls(): number[][] {
  return invokeMock.mock.calls
    .filter((c) => c[0] === 'set_focused_sessions')
    .map((c) => (c[1] as { sessionIds: number[] }).sessionIds);
}

function setFrontmost(value: boolean) {
  vi.spyOn(document, 'hasFocus').mockReturnValue(value);
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => (value ? 'visible' : 'hidden'),
  });
}

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockResolvedValue(undefined);
  useUiStore.setState({ activeTabId: null, splitPanes: [] });
  setFrontmost(true);
});

describe('useFrontmostSync', () => {
  it('reports the focused session once the window has a tab', async () => {
    useUiStore.setState({ activeTabId: 7, splitPanes: [] });
    renderHook(() => useFrontmostSync());
    await waitFor(() => expect(focusCalls()).toContainEqual([7]));
  });

  it('does not resend an unchanged set', async () => {
    // The selector recomputes on unrelated store writes; without the dedupe
    // this is an IPC call per monitor tick per window.
    useUiStore.setState({ activeTabId: 7, splitPanes: [] });
    const { rerender } = renderHook(() => useFrontmostSync());
    await waitFor(() => expect(focusCalls()).toHaveLength(1));
    rerender();
    act(() => {
      useUiStore.setState({ activeTabId: 7, splitPanes: [] });
    });
    rerender();
    expect(focusCalls()).toHaveLength(1);
  });

  it('sends a new set when the user switches panes', async () => {
    useUiStore.setState({ activeTabId: 7, splitPanes: [] });
    renderHook(() => useFrontmostSync());
    await waitFor(() => expect(focusCalls()).toHaveLength(1));
    act(() => {
      useUiStore.setState({ activeTabId: 9, splitPanes: [] });
    });
    await waitFor(() => expect(focusCalls()).toContainEqual([9]));
  });

  it('reports an empty set on blur, which is what starts the idle clock', async () => {
    useUiStore.setState({ activeTabId: 7, splitPanes: [] });
    renderHook(() => useFrontmostSync());
    await waitFor(() => expect(focusCalls()).toContainEqual([7]));

    setFrontmost(false);
    act(() => {
      window.dispatchEvent(new Event('blur'));
    });
    await waitFor(() => {
      const calls = focusCalls();
      expect(calls[calls.length - 1]).toEqual([]);
    });
  });

  it('keeps set_app_frontmost in step with the same events', async () => {
    renderHook(() => useFrontmostSync());
    await waitFor(() =>
      expect(invokeMock.mock.calls.some((c) => c[0] === 'set_app_frontmost')).toBe(true),
    );
    setFrontmost(false);
    act(() => {
      window.dispatchEvent(new Event('blur'));
    });
    await waitFor(() => {
      const calls = invokeMock.mock.calls.filter((c) => c[0] === 'set_app_frontmost');
      const last = calls[calls.length - 1];
      expect((last[1] as { frontmost: boolean }).frontmost).toBe(false);
    });
  });
});
