import { useMemo } from 'react';
import { useUiStore } from '../stores/ui';
import {
  SplitDirection,
  SplitPane,
  effectiveZoom,
  inputTargets,
  resolveSplitPanes,
} from '../lib/splitPanes';
import { TabId } from '../types';

export interface PaneLayout {
  /** Panes actually on screen, in layout order. Always contains the focused tab. */
  panes: SplitPane[];
  direction: SplitDirection;
  /**
   * Tabs a keystroke typed into the focused pane reaches — just that pane
   * normally, every visible pane while broadcast is on. Derived alongside
   * `panes` (same "which tabs share the terminal area" question) so a
   * broadcast can never name a pane the layout doesn't show.
   */
  inputTargets: TabId[];
  /** The zoomed pane, if the stored request still applies — see `effectiveZoom`. */
  zoomedTabId: TabId | null;
}

/**
 * Single source of truth for "which tabs are sharing the terminal area".
 *
 * Resolves the stored split (user intent) against the currently-visible tabs,
 * so a project switch or an unpruned closed tab can't leave a pane pointing
 * at a tab nobody can see. Both `App` (geometry) and `useMountedTabs` (LRU
 * eviction pinning) read this hook so they can't disagree.
 */
export function usePaneLayout(visibleTabs: TabId[]): PaneLayout {
  const splitPanes = useUiStore((s) => s.splitPanes);
  const direction = useUiStore((s) => s.splitDirection);
  const activeTabId = useUiStore((s) => s.activeTabId);
  const broadcast = useUiStore((s) => s.broadcastInput);
  const zoomedTabId = useUiStore((s) => s.zoomedTabId);

  const panes = useMemo(
    () => resolveSplitPanes(splitPanes, activeTabId, visibleTabs),
    [splitPanes, activeTabId, visibleTabs],
  );
  const targets = useMemo(
    () => inputTargets(splitPanes, activeTabId, visibleTabs, broadcast),
    [splitPanes, activeTabId, visibleTabs, broadcast],
  );
  const zoom = useMemo(() => effectiveZoom(panes, zoomedTabId), [panes, zoomedTabId]);

  return useMemo(
    () => ({ panes, direction, inputTargets: targets, zoomedTabId: zoom }),
    [panes, direction, targets, zoom],
  );
}
