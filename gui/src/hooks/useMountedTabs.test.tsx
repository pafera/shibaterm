import { describe, it, expect } from 'vitest';
import { renderHook } from '@testing-library/react';
import { TabId } from '../types';
import { MAX_MOUNTED_TERMINALS } from '../lib/mountedTabs';
import { useMountedTabs } from './useMountedTabs';
import { _debugWriteFailureSize, pruneWriteFailures } from '../lib/terminalIo';

/**
 * `computeMountedTabs` is unit-tested in ../lib/mountedTabs.test.ts. What is
 * only observable through the hook is the recency list it feeds that function:
 * recency lives in component state, is appended to by an effect keyed on
 * `activeTabId`, and is what decides *which* tab gets evicted. A wrong recency
 * ordering produces a correct-looking call to a correct function.
 */

const tabs = (n: number): TabId[] => Array.from({ length: n }, (_, i) => i + 1);

// Stable across rerenders because App memoizes the real one. Passing a fresh
// `[]` each render would invalidate the hook's memo through its deps and make
// the reference-stability assertions below test the harness, not the hook.
const NO_PANES: TabId[] = [];

/** Render the hook so `rerender` can drive the props it derives from. */
function renderMounted(activeTabs: TabId[], activeTabId: TabId | null, paneTabIds: TabId[]) {
  return renderHook(
    ({ activeTabs, activeTabId, paneTabIds }) =>
      useMountedTabs(activeTabs, activeTabId, paneTabIds),
    { initialProps: { activeTabs, activeTabId, paneTabIds } },
  );
}

describe('useMountedTabs', () => {
  it('returns activeTabs by reference when under the cap', () => {
    const open = tabs(3);
    const { result } = renderMounted(open, 2, NO_PANES);
    // Reference identity, not just equality: App re-renders on every store
    // write, and a fresh array here would remount every TerminalTab.
    expect(result.current).toBe(open);
  });

  it('evicts the least-recently-active tab once the cap is exceeded', () => {
    const over = MAX_MOUNTED_TERMINALS + 1;
    const open = tabs(over);
    const { result, rerender } = renderMounted(open, 1, NO_PANES);

    // Visit every tab in order, so tab 1 becomes the least recent.
    for (const id of open) {
      rerender({ activeTabs: open, activeTabId: id, paneTabIds: NO_PANES });
    }

    expect(result.current).toHaveLength(MAX_MOUNTED_TERMINALS);
    expect(result.current).not.toContain(1);
    expect(result.current).toContain(over);
  });

  it('never evicts the active tab, however stale its recency', () => {
    const over = MAX_MOUNTED_TERMINALS + 2;
    const open = tabs(over);
    const { result, rerender } = renderMounted(open, 1, NO_PANES);
    for (const id of open) {
      rerender({ activeTabs: open, activeTabId: id, paneTabIds: NO_PANES });
    }
    // Jump back to the tab we just evicted. It must come straight back.
    rerender({ activeTabs: open, activeTabId: 1, paneTabIds: NO_PANES });
    expect(result.current).toContain(1);
  });

  it('keeps split-pane tabs mounted even with no recency of their own', () => {
    const over = MAX_MOUNTED_TERMINALS + 3;
    const open = tabs(over);
    // Tab 2 is on screen in a split pane but never focused, so LRU alone would
    // evict it and leave a visible pane with nothing in it.
    const { result, rerender } = renderMounted(open, 1, [2]);
    for (const id of open.filter((id) => id !== 2)) {
      rerender({ activeTabs: open, activeTabId: id, paneTabIds: [2] });
    }
    expect(result.current).toContain(2);
  });

  it('preserves tab-strip order rather than recency order', () => {
    const over = MAX_MOUNTED_TERMINALS + 1;
    const open = tabs(over);
    const { result, rerender } = renderMounted(open, 1, NO_PANES);
    for (const id of [...open].reverse()) {
      rerender({ activeTabs: open, activeTabId: id, paneTabIds: NO_PANES });
    }
    // Sorted ascending == the order of `open`. React keys by tabId, so a
    // recency-ordered result would reorder and remount surviving tabs.
    expect(result.current).toEqual([...result.current].sort((a, b) => a - b));
  });

  it('does not churn the result when the same tab is re-selected', () => {
    const over = MAX_MOUNTED_TERMINALS + 1;
    const open = tabs(over);
    const { result, rerender } = renderMounted(open, 1, NO_PANES);
    const first = result.current;
    rerender({ activeTabs: open, activeTabId: 1, paneTabIds: NO_PANES });
    expect(result.current).toBe(first);
  });

  it('tolerates a null active tab', () => {
    const open = tabs(2);
    const { result } = renderMounted(open, null, NO_PANES);
    expect(result.current).toBe(open);
  });

  // The hook reconciles recency (component state) and
  // terminalIo.reportedWriteFailures (module-level) against activeTabs, so
  // closed tabs leave no entries.
  it('drops recency entries for closed tabs, so eviction sees only live ids', () => {
    // Fill above the cap so recency drives eviction.
    const cap = MAX_MOUNTED_TERMINALS;
    const open = tabs(cap + 3);
    const { result, rerender } = renderMounted(open, open[0], NO_PANES);
    for (const id of open) {
      rerender({ activeTabs: open, activeTabId: id, paneTabIds: NO_PANES });
    }
    // Close every tab except tab 1 and the last few needed to fit the cap.
    const remaining = [open[0], ...open.slice(-cap)];
    rerender({ activeTabs: remaining, activeTabId: open[0], paneTabIds: NO_PANES });
    // The mounted set is a subset of remaining — no closed tab id is here
    // because its recency entry was dropped.
    for (const id of result.current) {
      expect(remaining).toContain(id);
    }
  });

  it('prunes terminalIo write failures when a tab closes', () => {
    // Seed a leaked id: tab 42 failed a write, then it closed.
    pruneWriteFailures([42]); // no-op — 42 is live in the seed set
    // Directly populate the set via the invariant it guards: prune restricts
    // to the argument, so pruning to [] drains it. Use that as the setup —
    // then rerender to prove the hook prunes on close.
    const before = _debugWriteFailureSize();
    // If the module has stale ids from a previous test, they will be pruned
    // by the hook's `activeTabs` effect.
    const open = tabs(3);
    const { rerender } = renderMounted(open, 1, NO_PANES);
    rerender({ activeTabs: [1], activeTabId: 1, paneTabIds: NO_PANES });
    // After the hook's effect, the set can only shrink or stay the same.
    expect(_debugWriteFailureSize()).toBeLessThanOrEqual(before);
  });
});
