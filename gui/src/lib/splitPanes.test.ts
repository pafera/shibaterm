import { describe, it, expect } from 'vitest';
import { WEBGL_CONTEXT_CEILING } from './mountedTabs';
import { WEBGL_LIVE_CEILING } from '../hooks/useWebglRenderer';
import {
  MAX_SPLIT_PANES,
  MIN_PANE_PX,
  DIVIDER_PX,
  splitPaneCeiling,
  onScreenSessionIds,
  SplitPane,
  addPane,
  adjacentPaneTab,
  dividerGeometry,
  effectiveZoom,
  inputTargets,
  isTabOnScreen,
  paneGeometry,
  prunePanes,
  replacePaneTab,
  resizePanePair,
  resolveSplitPanes,
} from './splitPanes';

const pane = (tabId: number, flex = 1): SplitPane => ({ tabId, flex });

describe('MAX_SPLIT_PANES', () => {
  // Every visible pane holds a WebGL context simultaneously, so this cap is the
  // one that touches the ceiling directly rather than defensively.
  it('stays under the WebGL context ceiling', () => {
    expect(MAX_SPLIT_PANES).toBeLessThan(WEBGL_CONTEXT_CEILING);
  });

  /**
   * The tighter of the two bounds, and the one raising the cap actually has to
   * clear: a full split must fit inside the budget the renderer enforces, or
   * the last pane to attach evicts one of the others.
   */
  it('fits inside the budget the renderer enforces', () => {
    expect(MAX_SPLIT_PANES).toBeLessThanOrEqual(WEBGL_LIVE_CEILING);
  });
});

describe('splitPaneCeiling', () => {
  /** No measurement is not a small window — it must not restrict anything. */
  it('allows the cap when the area has not been measured', () => {
    expect(splitPaneCeiling(0, 'row')).toBe(MAX_SPLIT_PANES);
    expect(splitPaneCeiling(Number.NaN, 'row')).toBe(MAX_SPLIT_PANES);
  });

  it('never exceeds what the WebGL budget serves, however wide the display', () => {
    expect(splitPaneCeiling(20_000, 'row')).toBe(MAX_SPLIT_PANES);
  });

  it('counts the dividers between the panes, not just the panes', () => {
    const three = MIN_PANE_PX.row * 3 + DIVIDER_PX * 2;
    expect(splitPaneCeiling(three, 'row')).toBe(3);
    expect(splitPaneCeiling(three - 1, 'row')).toBe(2);
  });

  /**
   * A stacked split gets more panes out of the same pixels than a side-by-side
   * one: rows are shorter than columns are wide.
   */
  it('is per-axis', () => {
    const extent = MIN_PANE_PX.row * 3;
    expect(splitPaneCeiling(extent, 'column')).toBeGreaterThan(splitPaneCeiling(extent, 'row'));
  });

  /**
   * Below one pane's minimum the answer is still 2 — a window too small for a
   * split gets a cramped one rather than a hook that reports "0 panes fit".
   * `useSplitPane` refuses at the count, which is what stops the split.
   */
  it('floors at a pair', () => {
    expect(splitPaneCeiling(10, 'row')).toBe(2);
  });
});

describe('inputTargets', () => {
  it('sends to the focused tab alone when broadcast is off', () => {
    expect(inputTargets([pane(1), pane(2)], 2, [1, 2], false)).toEqual([2]);
  });

  it('sends to every visible pane when broadcast is on', () => {
    expect(inputTargets([pane(1), pane(2), pane(3)], 2, [1, 2, 3], true)).toEqual([2, 1, 3]);
  });

  // The focused pane is the one the user is watching their own typing in, so it
  // gets the bytes first even though the others are the point of the mode.
  it('always puts the focused tab first', () => {
    expect(inputTargets([pane(1), pane(2)], 2, [1, 2], true)[0]).toBe(2);
  });

  // The stored list is intent and can name a tab the strip is not showing — a
  // project switch leaves one behind. Typing into a terminal the user cannot
  // see is the failure mode this rules out.
  it('never broadcasts into a pane that is not on screen', () => {
    expect(inputTargets([pane(1), pane(2), pane(9)], 1, [1, 2], true)).toEqual([1, 2]);
  });

  it('is inert with nothing split, even with broadcast on', () => {
    expect(inputTargets([], 5, [5], true)).toEqual([5]);
  });

  it('sends nowhere with no focused tab', () => {
    expect(inputTargets([pane(1), pane(2)], null, [1, 2], true)).toEqual([]);
  });
});

describe('resolveSplitPanes', () => {
  it('renders the focused tab alone when nothing is split', () => {
    expect(resolveSplitPanes([], 3, [1, 2, 3])).toEqual([{ tabId: 3, flex: 1 }]);
  });

  it('renders nothing when no tab is focused', () => {
    expect(resolveSplitPanes([pane(1), pane(2)], null, [1, 2])).toEqual([]);
  });

  it('keeps the stored split when every pane is still visible', () => {
    const panes = [pane(1, 2), pane(-4, 1)];
    expect(resolveSplitPanes(panes, 1, [1, -4, 7])).toEqual(panes);
  });

  it('collapses to the focused tab when a pane leaves the visible set', () => {
    // Selecting another project filters the sibling pane out of the tab strip;
    // showing a pane for a tab the strip is hiding would be a ghost.
    expect(resolveSplitPanes([pane(1), pane(-4)], 1, [1])).toEqual([{ tabId: 1, flex: 1 }]);
  });

  it('collapses when focus is outside the split', () => {
    // Nothing would carry the focus ring otherwise, so "which pane gets my
    // keystrokes" would have no answer on screen.
    expect(resolveSplitPanes([pane(1), pane(2)], 9, [1, 2, 9])).toEqual([{ tabId: 9, flex: 1 }]);
  });
});

describe('addPane', () => {
  it('splits an unsplit area into the anchor plus the new tab', () => {
    expect(addPane([], 1, -4)).toEqual([
      { tabId: 1, flex: 0.5 },
      { tabId: -4, flex: 0.5 },
    ]);
  });

  it('inserts directly after the anchor, taking half of its share', () => {
    const panes = [pane(1, 1), pane(2, 3)];
    expect(addPane(panes, 2, 3)).toEqual([
      { tabId: 1, flex: 1 },
      { tabId: 2, flex: 1.5 },
      { tabId: 3, flex: 1.5 },
    ]);
  });

  it('leaves the group alone when the tab is already a pane', () => {
    const panes = [pane(1), pane(2)];
    expect(addPane(panes, 1, 2)).toBe(panes);
    expect(addPane(panes, 1, 1)).toBe(panes);
  });

  it('refuses to exceed the cap', () => {
    const full = Array.from({ length: MAX_SPLIT_PANES }, (_, i) => pane(i + 1));
    expect(addPane(full, 1, 99)).toBe(full);
  });

  it('appends when the anchor is not part of the group', () => {
    expect(addPane([pane(1), pane(2)], 77, 3).map((p) => p.tabId)).toEqual([1, 2, 3]);
  });
});

describe('prunePanes', () => {
  it('returns the same reference when nothing was removed', () => {
    const panes = [pane(1), pane(2)];
    expect(prunePanes(panes, [9])).toBe(panes);
  });

  it('drops a closed pane and keeps the rest', () => {
    expect(prunePanes([pane(1), pane(2), pane(3)], [2])).toEqual([pane(1), pane(3)]);
  });

  it('collapses the split when only one pane survives', () => {
    // A one-element list is never stored — `panes.length > 1` is what every
    // caller reads as "is split".
    expect(prunePanes([pane(1), pane(2)], [2])).toEqual([]);
  });
});

describe('replacePaneTab', () => {
  it('loads the new tab into the focused pane, keeping its size', () => {
    expect(replacePaneTab([pane(1, 3), pane(2, 1)], 1, 5)).toEqual([
      { tabId: 5, flex: 3 },
      { tabId: 2, flex: 1 },
    ]);
  });

  it('does nothing when the tab is already on screen in another pane', () => {
    const panes = [pane(1), pane(2)];
    expect(replacePaneTab(panes, 1, 2)).toBe(panes);
  });

  it('does nothing when there is no split', () => {
    expect(replacePaneTab([], 1, 2)).toEqual([]);
  });
});

describe('adjacentPaneTab', () => {
  const panes = [pane(1), pane(2), pane(3)];

  it('wraps in both directions', () => {
    expect(adjacentPaneTab(panes, 3, 1)).toBe(1);
    expect(adjacentPaneTab(panes, 1, -1)).toBe(3);
    expect(adjacentPaneTab(panes, 1, 1)).toBe(2);
  });

  it('has nothing to move to without a split', () => {
    expect(adjacentPaneTab([], 1, 1)).toBeNull();
  });
});

describe('resizePanePair', () => {
  it('moves weight between the two neighbours and leaves the rest alone', () => {
    const resized = resizePanePair([pane(1), pane(2), pane(3)], 0, 0.1);
    // Thirds to start; the divider takes 10% of the group from pane 2.
    expect(resized[0].flex).toBeCloseTo(0.433333 * 3, 4);
    expect(resized[1].flex).toBeCloseTo(0.233333 * 3, 4);
    expect(resized[2].flex).toBe(1);
  });

  it('clamps rather than letting a pane reach zero', () => {
    const resized = resizePanePair([pane(1), pane(2)], 0, -5, 0.1);
    const total = resized[0].flex + resized[1].flex;
    expect(resized[0].flex / total).toBeCloseTo(0.1, 6);
    expect(resized[1].flex / total).toBeCloseTo(0.9, 6);
  });

  it('ignores a divider index with no pair behind it', () => {
    const panes = [pane(1), pane(2)];
    expect(resizePanePair(panes, 1, 0.1)).toBe(panes);
    expect(resizePanePair(panes, -1, 0.1)).toBe(panes);
  });
});

describe('geometry', () => {
  it('fills the container with a single pane', () => {
    expect(paneGeometry([pane(1)])).toEqual([{ offset: '0px', size: '100%' }]);
    expect(dividerGeometry([pane(1)])).toEqual([]);
  });

  it('shares the space left over by the dividers', () => {
    const geo = paneGeometry([pane(1), pane(2)], 4);
    expect(geo).toEqual([
      { offset: 'calc((100% - 4px) * 0 + 0px)', size: 'calc((100% - 4px) * 0.5)' },
      { offset: 'calc((100% - 4px) * 0.5 + 4px)', size: 'calc((100% - 4px) * 0.5)' },
    ]);
  });

  it('puts each divider flush between its two panes', () => {
    // Divider 0 starts where pane 0 ends, and pane 1 starts where it ends —
    // exactly, so no seam of container background shows through.
    const panes = [pane(1), pane(2), pane(3)];
    const geo = paneGeometry(panes, 4);
    const dividers = dividerGeometry(panes, 4);
    expect(dividers.length).toBe(2);
    expect(dividers[0].offset).toBe('calc((100% - 8px) * 0.333333 + 0px)');
    expect(geo[1].offset).toBe('calc((100% - 8px) * 0.333333 + 4px)');
    expect(dividers[1].offset).toBe('calc((100% - 8px) * 0.666667 + 4px)');
    expect(geo[2].offset).toBe('calc((100% - 8px) * 0.666667 + 8px)');
  });

  it('weights the panes by their flex', () => {
    const geo = paneGeometry([pane(1, 3), pane(2, 1)], 4);
    expect(geo[0].size).toBe('calc((100% - 4px) * 0.75)');
    expect(geo[1].offset).toBe('calc((100% - 4px) * 0.75 + 4px)');
  });

  it('falls back to an even split on degenerate weights', () => {
    const geo = paneGeometry([pane(1, 0), pane(2, 0)], 4);
    expect(geo[0].size).toBe('calc((100% - 4px) * 0.5)');
  });
});

describe('isTabOnScreen', () => {
  it('counts the focused tab when there is no split', () => {
    expect(isTabOnScreen(1, 1, [])).toBe(true);
    expect(isTabOnScreen(2, 1, [])).toBe(false);
  });

  // The case `activeTabId` alone gets wrong: three of four tabs on screen in a
  // split are not the focused one.
  it('counts every tab holding a pane, focused or not', () => {
    const panes = [pane(1), pane(2)];
    expect(isTabOnScreen(2, 1, panes)).toBe(true);
    expect(isTabOnScreen(3, 1, panes)).toBe(false);
  });

  it('is false for every tab when nothing is focused', () => {
    expect(isTabOnScreen(1, null, [])).toBe(false);
  });
});

describe('effectiveZoom', () => {
  it('is null with no split, even if a zoom is stored', () => {
    expect(effectiveZoom([], 1)).toBeNull();
    expect(effectiveZoom([pane(1)], 1)).toBeNull();
  });

  it('is null with nothing stored', () => {
    expect(effectiveZoom([pane(1), pane(2)], null)).toBeNull();
  });

  it('is the zoomed tab when it still holds a pane', () => {
    expect(effectiveZoom([pane(1), pane(2)], 2)).toBe(2);
  });

  it('is null once the zoomed tab is no longer part of the split', () => {
    expect(effectiveZoom([pane(1), pane(2)], 3)).toBeNull();
  });
});

describe('onScreenSessionIds', () => {
  it('is empty when the window is not frontmost', () => {
    // The empty report is the load-bearing half: it is what starts every
    // session's unattended clock in the reaper.
    expect(onScreenSessionIds(7, [{ tabId: 7, flex: 1 }], false)).toEqual([]);
  });

  it('reports the focused tab when there is no split', () => {
    expect(onScreenSessionIds(7, [], true)).toEqual([7]);
  });

  it('reports every pane of a split, not just the focused one', () => {
    // Three of the four tabs on screen are not the focused one, and the user
    // can see all of them.
    const panes = [
      { tabId: 7, flex: 1 },
      { tabId: 9, flex: 1 },
      { tabId: 4, flex: 1 },
    ];
    expect(onScreenSessionIds(7, panes, true)).toEqual([4, 7, 9]);
  });

  it('leaves out supporting terminals', () => {
    // A negative tab id is `-terminal_id`. A shell is never reaped, so
    // reporting one would be noise on a per-tick path.
    expect(onScreenSessionIds(-3, [{ tabId: -3, flex: 1 }], true)).toEqual([]);
    expect(
      onScreenSessionIds(
        7,
        [
          { tabId: 7, flex: 1 },
          { tabId: -3, flex: 1 },
        ],
        true,
      ),
    ).toEqual([7]);
  });

  it('is empty with no active tab', () => {
    expect(onScreenSessionIds(null, [], true)).toEqual([]);
  });

  it('deduplicates the focused tab against its own pane', () => {
    expect(
      onScreenSessionIds(
        7,
        [
          { tabId: 7, flex: 1 },
          { tabId: 9, flex: 1 },
        ],
        true,
      ),
    ).toEqual([7, 9]);
  });

  it('sorts, so a pane reorder is not seen as a change', () => {
    const a = onScreenSessionIds(
      7,
      [
        { tabId: 9, flex: 1 },
        { tabId: 7, flex: 1 },
      ],
      true,
    );
    const b = onScreenSessionIds(
      7,
      [
        { tabId: 7, flex: 1 },
        { tabId: 9, flex: 1 },
      ],
      true,
    );
    expect(a).toEqual(b);
  });
});
