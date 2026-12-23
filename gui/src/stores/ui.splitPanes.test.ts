import { describe, it, expect, beforeEach } from 'vitest';
import { useDomainStore } from './domain';
import { useUiStore } from './ui';

/**
 * How the split reacts to the things that move focus.
 *
 * The layout arithmetic is covered by `lib/splitPanes.test.ts`; what is tested
 * here is the store's half — which tab a focus change lands on, and which pane
 * survives when a tab closes underneath one.
 */
const paneTabs = (): number[] => useUiStore.getState().splitPanes.map((pane) => pane.tabId);

describe('split panes in the UI store', () => {
  beforeEach(() => {
    useDomainStore.setState({ sessions: [], supportingTerminals: [], activeTabs: [] });
    useUiStore.setState({
      activeTabId: null,
      splitPanes: [],
      splitDirection: 'row',
      pendingSplit: null,
      lastActiveTabByProject: {},
      terminalSearchTabId: null,
    });
  });

  it('splits the focused tab against another and hands it the keyboard', () => {
    const ui = useUiStore.getState();
    ui.setActiveTab(1);
    ui.splitPaneWithTab(1, -4, 'column');

    expect(paneTabs()).toEqual([1, -4]);
    expect(useUiStore.getState().splitDirection).toBe('column');
    expect(useUiStore.getState().activeTabId).toBe(-4);
  });

  it('loads a tab picked from the strip into the focused pane', () => {
    const ui = useUiStore.getState();
    ui.setActiveTab(1);
    ui.splitPaneWithTab(1, 2, 'row');
    // Focus is on pane 2 (the new one); picking tab 3 must replace *that* pane.
    useUiStore.getState().setActiveTab(3);

    expect(paneTabs()).toEqual([1, 3]);
    expect(useUiStore.getState().activeTabId).toBe(3);
  });

  it('just moves focus when the picked tab is already another pane', () => {
    const ui = useUiStore.getState();
    ui.setActiveTab(1);
    ui.splitPaneWithTab(1, 2, 'row');
    useUiStore.getState().setActiveTab(1);

    expect(paneTabs()).toEqual([1, 2]);
    expect(useUiStore.getState().activeTabId).toBe(1);
  });

  it('collapses the split when a pane’s tab closes', () => {
    const domain = useDomainStore.getState();
    domain.openTab(1);
    domain.openTab(2);
    useUiStore.getState().splitPaneWithTab(1, 2, 'row');
    expect(paneTabs()).toEqual([1, 2]);

    useDomainStore.getState().closeTab(2);

    // One pane is never stored, and focus falls back to the survivor rather
    // than to a pane slot that no longer has anything in it.
    expect(paneTabs()).toEqual([]);
    expect(useUiStore.getState().activeTabId).toBe(1);
  });

  it('keeps the other panes when one of three closes', () => {
    const domain = useDomainStore.getState();
    [1, 2, 3].forEach((id) => domain.openTab(id));
    const ui = useUiStore.getState();
    ui.setActiveTab(1);
    ui.splitPaneWithTab(1, 2, 'row');
    ui.splitPaneWithTab(2, 3, 'row');
    expect(paneTabs()).toEqual([1, 2, 3]);

    useDomainStore.getState().closeTab(2);

    expect(paneTabs()).toEqual([1, 3]);
  });

  it('routes a tab opened for a pending split into a new pane, not the focused one', () => {
    const domain = useDomainStore.getState();
    domain.openTab(1);
    domain.openTab(2);
    const ui = useUiStore.getState();
    ui.setActiveTab(1);
    ui.splitPaneWithTab(1, 2, 'row');

    // A split with nothing left to show spawns a shell, and its tab arrives
    // through openTab — which moves focus, and would therefore *replace* a pane
    // rather than add one if the pending split were not recorded first.
    useUiStore.getState().beginPendingSplit(2, 'column');
    useDomainStore.getState().openTab(-9);

    expect(paneTabs()).toEqual([1, 2, -9]);
    expect(useUiStore.getState().activeTabId).toBe(-9);
    expect(useUiStore.getState().splitDirection).toBe('column');
    expect(useUiStore.getState().pendingSplit).toBeNull();
  });

  it('cycles focus through the panes and wraps', () => {
    const ui = useUiStore.getState();
    ui.setActiveTab(1);
    ui.splitPaneWithTab(1, 2, 'row');
    ui.splitPaneWithTab(2, 3, 'row');

    useUiStore.getState().setActiveTab(1);
    useUiStore.getState().focusAdjacentPane(1);
    expect(useUiStore.getState().activeTabId).toBe(2);
    useUiStore.getState().focusAdjacentPane(1);
    expect(useUiStore.getState().activeTabId).toBe(3);
    useUiStore.getState().focusAdjacentPane(1);
    expect(useUiStore.getState().activeTabId).toBe(1);
  });

  it('unsplits without closing anything', () => {
    const domain = useDomainStore.getState();
    domain.openTab(1);
    domain.openTab(2);
    useUiStore.getState().splitPaneWithTab(1, 2, 'row');

    useUiStore.getState().unsplitPanes();

    expect(paneTabs()).toEqual([]);
    // The other pane's tab is still open — unsplit hides a layout, it does not
    // close a terminal.
    expect(useDomainStore.getState().activeTabs).toEqual([1, 2]);
    expect(useUiStore.getState().activeTabId).toBe(2);
  });

  // Broadcast means nothing with one pane, and an armed flag surviving into the
  // next split would silently synchronize a split the user did not ask to
  // synchronize.
  it('disarms broadcast when the split collapses', () => {
    const domain = useDomainStore.getState();
    domain.openTab(1);
    domain.openTab(2);
    useUiStore.getState().splitPaneWithTab(1, 2, 'row');
    useUiStore.getState().toggleBroadcastInput();
    expect(useUiStore.getState().broadcastInput).toBe(true);

    useUiStore.getState().unsplitPanes();

    expect(useUiStore.getState().broadcastInput).toBe(false);
  });

  it('zooms the focused pane and toggles back', () => {
    const domain = useDomainStore.getState();
    domain.openTab(1);
    domain.openTab(2);
    useUiStore.getState().splitPaneWithTab(1, 2, 'row');

    useUiStore.getState().toggleZoomPane();
    expect(useUiStore.getState().zoomedTabId).toBe(2);
    // The split itself is untouched — zoom hides, it does not destroy.
    expect(paneTabs()).toEqual([1, 2]);

    useUiStore.getState().toggleZoomPane();
    expect(useUiStore.getState().zoomedTabId).toBeNull();
  });

  it('re-zooms onto whichever pane has focus, replacing the previous zoom', () => {
    const domain = useDomainStore.getState();
    [1, 2].forEach((id) => domain.openTab(id));
    useUiStore.getState().splitPaneWithTab(1, 2, 'row');
    useUiStore.getState().setActiveTab(1);
    useUiStore.getState().toggleZoomPane();
    expect(useUiStore.getState().zoomedTabId).toBe(1);

    useUiStore.getState().setActiveTab(2);
    useUiStore.getState().toggleZoomPane();
    expect(useUiStore.getState().zoomedTabId).toBe(2);
  });

  it('clears zoom when the split collapses or grows', () => {
    const domain = useDomainStore.getState();
    [1, 2, 3].forEach((id) => domain.openTab(id));
    const ui = useUiStore.getState();
    ui.setActiveTab(1);
    ui.splitPaneWithTab(1, 2, 'row');
    // splitPaneWithTab hands focus to the new pane (2).
    ui.toggleZoomPane();
    expect(useUiStore.getState().zoomedTabId).toBe(2);

    ui.unsplitPanes();
    expect(useUiStore.getState().zoomedTabId).toBeNull();

    ui.splitPaneWithTab(1, 2, 'row');
    ui.toggleZoomPane();
    expect(useUiStore.getState().zoomedTabId).toBe(2);

    // Adding a third pane must surface it, not leave it hidden behind the zoom.
    ui.splitPaneWithTab(2, 3, 'row');
    expect(useUiStore.getState().zoomedTabId).toBeNull();
  });

  it('ignores a stale size write after the group changed', () => {
    const ui = useUiStore.getState();
    ui.setActiveTab(1);
    ui.splitPaneWithTab(1, 2, 'row');
    const before = useUiStore.getState().splitPanes.map((pane) => pane.flex);

    // A drag in flight while a third pane appears would otherwise write two
    // sizes onto three panes.
    useUiStore.getState().setSplitPaneFlex([0.9, 0.1, 0.5]);

    expect(useUiStore.getState().splitPanes.map((pane) => pane.flex)).toEqual(before);
  });
});
