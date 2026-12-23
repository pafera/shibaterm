import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';

const h = vi.hoisted(() => ({ resumed: [] as number[] }));

vi.mock('../lib/resumeDormantSession', () => ({
  resumeDormantSession: (id: number) => {
    h.resumed.push(id);
    return Promise.resolve();
  },
}));

import { useLazyRestoreResume } from './useLazyRestoreResume';
import { useUiStore } from '../stores/ui';

/**
 * The effect does not only run when focus moves. `pendingRestoreResume` is one
 * of its deps, so anything that writes that array re-runs it against whatever
 * tab is focused at the time — which is what makes the reap of a focused tab
 * the case worth pinning.
 */
describe('useLazyRestoreResume', () => {
  beforeEach(() => {
    h.resumed.length = 0;
    useUiStore.setState({
      activeTabId: null,
      pendingRestoreResume: [],
      restoreResumeFailures: {},
      reapedSessions: {},
    });
  });

  it('resumes a dormant restored tab when it is the focused one', () => {
    useUiStore.setState({ activeTabId: 4, pendingRestoreResume: [4] });

    renderHook(() => useLazyRestoreResume());

    expect(h.resumed).toEqual([4]);
  });

  // The reap ends the process; auto-resuming would spawn it again in the same
  // tick, so the memory is never reclaimed and the "Paused after N min idle"
  // panel only flashes. The backend reaps only while the app is backgrounded,
  // and the focused tab is exactly the session most likely to be reaped.
  it('does not undo a reap of the tab that happens to be focused', () => {
    useUiStore.setState({ activeTabId: 4 });

    renderHook(() => useLazyRestoreResume());
    act(() => {
      useUiStore.getState().markSessionReaped(4, 30);
    });

    expect(h.resumed).toEqual([]);
  });

  // Clicking Resume goes straight to `resumeDormantSession`; the entry clears
  // when the session comes back live. Until then focus must stay inert.
  it('leaves a reaped tab inert across a refocus', () => {
    useUiStore.setState({ activeTabId: 9, pendingRestoreResume: [4, 9] });
    useUiStore.getState().markSessionReaped(4, 30);
    h.resumed.length = 0;

    const { rerender } = renderHook(() => useLazyRestoreResume());
    act(() => {
      useUiStore.setState({ activeTabId: 4 });
    });
    rerender();

    // 9 is dormant-from-restore and focused first, so it resumes; 4 is the
    // reaped one, and refocusing it must still do nothing.
    expect(h.resumed).not.toContain(4);
  });

  it('resumes again once the reap has been cleared', () => {
    useUiStore.setState({ activeTabId: 4 });
    useUiStore.getState().markSessionReaped(4, 30);

    renderHook(() => useLazyRestoreResume());
    act(() => {
      useUiStore.getState().clearPendingRestoreResume(4);
      useUiStore.setState({ pendingRestoreResume: [4] });
    });

    expect(h.resumed).toEqual([4]);
  });
});
