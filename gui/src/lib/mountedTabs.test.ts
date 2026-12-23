import { describe, it, expect } from 'vitest';
import {
  computeMountedTabs,
  mountedTabCap,
  MAX_MOUNTED_TERMINALS,
  MIN_MOUNTED_TERMINALS,
  MOUNTED_SCROLLBACK_BUDGET_LINES,
  WEBGL_CONTEXT_CEILING,
} from './mountedTabs';
import { scrollbackLines } from './scrollback';
import { DEFAULT_APPEARANCE } from '../types';

describe('MAX_MOUNTED_TERMINALS', () => {
  // The blank-black-tab bug this cap exists to fix was WKWebView evicting the
  // oldest WebGL context once too many were live. The cap was correct and the
  // reason was written down, but nothing connected the two — so raising the cap
  // past the ceiling would have reintroduced the bug with the explanation of it
  // still sitting in the comment above. This is that connection.
  it('leaves headroom under the WebGL context ceiling even if every mounted tab holds a context', () => {
    expect(MAX_MOUNTED_TERMINALS).toBeLessThan(WEBGL_CONTEXT_CEILING);
  });
});

describe('computeMountedTabs', () => {
  it('returns the same array reference when at or under the cap', () => {
    const tabs = [1, 2, 3];
    // Under cap → identical behavior to legacy "mount everything".
    expect(computeMountedTabs(tabs, 2, [2, 1, 3], 5)).toBe(tabs);
    // Exactly at cap → still all mounted.
    expect(computeMountedTabs([1, 2, 3], 1, [], 3)).toEqual([1, 2, 3]);
  });

  it('keeps only the most-recently-active tabs when over the cap', () => {
    const tabs = [1, 2, 3, 4, 5];
    // recency: 5 is most recent, then 4, 3, 2, 1. Cap 3 → keep 5,4,3.
    const kept = computeMountedTabs(tabs, 5, [5, 4, 3, 2, 1], 3);
    expect(new Set(kept)).toEqual(new Set([3, 4, 5]));
    // Result preserves tab-strip order, not recency order.
    expect(kept).toEqual([3, 4, 5]);
  });

  it('always keeps the active tab even if it is the least-recently-active', () => {
    const tabs = [1, 2, 3, 4, 5];
    // Active tab is 1 (oldest in recency) — it must survive eviction.
    const kept = computeMountedTabs(tabs, 1, [5, 4, 3, 2, 1], 2);
    expect(kept).toContain(1);
    expect(kept.length).toBe(2);
    // 1 (active) + 5 (most recent non-active).
    expect(new Set(kept)).toEqual(new Set([1, 5]));
  });

  it('evicts a tab that drops out of the recency window on re-selection', () => {
    const tabs = [1, 2, 3, 4];
    // Was viewing 4; kept set at cap 2 with recency [4,3,2,1] → {4,3}.
    expect(new Set(computeMountedTabs(tabs, 4, [4, 3, 2, 1], 2))).toEqual(new Set([3, 4]));
    // User re-selects 1 → recency becomes [1,4,3,2]; now {1,4}. 3 is evicted.
    expect(new Set(computeMountedTabs(tabs, 1, [1, 4, 3, 2], 2))).toEqual(new Set([1, 4]));
  });

  it('fills remaining slots with never-activated tabs deterministically', () => {
    const tabs = [1, 2, 3, 4, 5];
    // Only tab 3 has ever been active; recency has just [3]. Cap 3.
    const kept = computeMountedTabs(tabs, 3, [3], 3);
    expect(kept.length).toBe(3);
    expect(kept).toContain(3); // active always kept
    // Fill order walks activeTabs: 1, 2 come before 4, 5.
    expect(kept).toEqual([1, 2, 3]);
  });

  it('ignores recency/active ids that are no longer open', () => {
    const tabs = [1, 2, 3, 4, 5];
    // 99 (active) and 88 are closed; must not appear or crash.
    const kept = computeMountedTabs(tabs, 99, [99, 88, 5, 4], 2);
    expect(kept.every((id) => tabs.includes(id))).toBe(true);
    expect(new Set(kept)).toEqual(new Set([4, 5]));
  });

  it('never evicts a pinned tab, however stale', () => {
    const tabs = [1, 2, 3, 4, 5];
    // Tab 5 is a split pane the user is watching but not typing in, so it has
    // no recency to protect it — unpinned, LRU would unmount it and leave a
    // hole in the layout.
    const kept = computeMountedTabs(tabs, 1, [1, 2, 3, 4], 2, [5]);
    expect(kept).toEqual([1, 5]);
  });

  it('ignores pinned ids that are not open', () => {
    const tabs = [1, 2, 3];
    expect(computeMountedTabs(tabs, 1, [1], 2, [99])).toEqual([1, 2]);
  });

  it('uses a sane default cap', () => {
    expect(MAX_MOUNTED_TERMINALS).toBe(12);
    // 12 open tabs: unchanged; the 13th triggers eviction.
    const twelve = Array.from({ length: 12 }, (_, i) => i + 1);
    expect(computeMountedTabs(twelve, 1, twelve)).toBe(twelve);
    const thirteen = Array.from({ length: 13 }, (_, i) => i + 1);
    expect(computeMountedTabs(thirteen, 13, [...thirteen].reverse()).length).toBe(12);
  });
});

describe('mountedTabCap', () => {
  // The mount cap and the scrollback setting used to be independent constants,
  // and independent constants multiply: raising scrollback to "unlimited" put
  // 12 × 25,000 rows on the WebContent heap with nothing objecting. Asserting
  // the *product* is the only form of this rule a settings change cannot walk
  // out of — a comment asking the two to stay consistent is enforced by nothing.
  it('bounds the product of mounted tabs and scrollback rows', () => {
    for (const configured of [0, 1000, 5000, 10_000, 20_000, 25_000, 100_000]) {
      const perTab = scrollbackLines(configured);
      const cap = mountedTabCap(perTab);
      // Above the floor the budget is what binds; at the floor a split layout
      // is what binds, and scrollback is the knob the user has to turn instead.
      if (cap > MIN_MOUNTED_TERMINALS) {
        expect(cap * perTab).toBeLessThanOrEqual(MOUNTED_SCROLLBACK_BUDGET_LINES);
      }
    }
  });

  it('leaves the default install at the full mount cap', () => {
    // The budget is chosen so lowering the default did not also silently halve
    // how many tabs a normal user can keep open.
    expect(mountedTabCap(scrollbackLines(DEFAULT_APPEARANCE.scrollback_lines))).toBe(
      MAX_MOUNTED_TERMINALS,
    );
  });

  it('never squeezes the cap below a full four-pane split', () => {
    expect(mountedTabCap(10_000_000)).toBe(MIN_MOUNTED_TERMINALS);
  });

  // The fixture that stands in for the config in tests can leave the field out, and an undefined
  // cap silently mounts zero panes.
  it('falls back to the full cap for a non-finite input, instead of NaN', () => {
    expect(mountedTabCap(undefined as unknown as number)).toBe(MAX_MOUNTED_TERMINALS);
    expect(mountedTabCap(NaN)).toBe(MAX_MOUNTED_TERMINALS);
  });
});
