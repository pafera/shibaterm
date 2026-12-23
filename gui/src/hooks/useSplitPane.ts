import { useCallback } from 'react';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import { SplitDirection, resolveSplitPanes, splitPaneCeiling } from '../lib/splitPanes';
import { sessionIdForTab } from '../lib/selection';
import { notifyError } from '../lib/notifications';
import { explainToolSpawnError } from '../lib/toolErrors';
import { TabId } from '../types';
import { useLatestRef } from './useLatestRef';
import { useSpawnShell } from './useSpawnShell';

/**
 * The "split right / split down" action.
 *
 * What goes in the new pane, in order of preference:
 *  1. Another tab of the **same session** that's open but not on screen.
 *  2. Any other visible tab, so a split never spawns an unasked-for process.
 *  3. Failing both, a fresh supporting shell for the focused session.
 *
 * `visibleTabs` is passed in rather than re-derived, to avoid the drift
 * `useVisibleTabs` exists to prevent.
 *
 * `areaRef` is the terminal area itself, measured at the moment of the split:
 * the pane ceiling is what the current window fits, not a constant, so a
 * wide display splits further than a narrow one and neither produces panes
 * too small to type in.
 */
export function useSplitPane(
  visibleTabs: TabId[],
  areaRef: React.RefObject<HTMLElement | null>,
): (direction: SplitDirection) => void {
  const spawnShell = useSpawnShell();

  // Read through a ref so the returned callback stays stable — it is handed to
  // the window-level keydown listener, which registers once for its lifetime.
  const visibleTabsRef = useLatestRef(visibleTabs);

  return useCallback(
    (direction: SplitDirection) => {
      void (async () => {
        const ui = useUiStore.getState();
        const anchorTabId = ui.activeTabId;
        if (anchorTabId === null) return; // nothing focused, nothing to split

        const visible = visibleTabsRef.current;
        const onScreen = resolveSplitPanes(ui.splitPanes, anchorTabId, visible);
        const bounds = areaRef.current?.getBoundingClientRect();
        const extent = direction === 'row' ? (bounds?.width ?? 0) : (bounds?.height ?? 0);
        const ceiling = splitPaneCeiling(extent, direction);
        if (onScreen.length >= ceiling) {
          notifyError(
            'Cannot split further',
            `This window fits ${ceiling} panes ${direction === 'row' ? 'side by side' : 'stacked'}. Close one, or resize the window.`,
          );
          return;
        }

        const { supportingTerminals } = useDomainStore.getState();
        const shown = new Set(onScreen.map((pane) => pane.tabId));
        const sessionId = sessionIdForTab(anchorTabId, supportingTerminals);
        const candidates = visible.filter((tabId) => !shown.has(tabId));
        const sibling =
          sessionId === null
            ? undefined
            : candidates.find((tabId) => sessionIdForTab(tabId, supportingTerminals) === sessionId);
        const candidate = sibling ?? candidates[0];

        if (candidate !== undefined) {
          ui.splitPaneWithTab(anchorTabId, candidate, direction);
          return;
        }

        if (sessionId === null) return;
        // The new tab arrives through `openTab`, whose `tab-opened` event would
        // otherwise route it into the focused pane; the pending split is what
        // tells that handler to add a pane instead of replacing one.
        ui.beginPendingSplit(anchorTabId, direction);
        try {
          await spawnShell(sessionId);
        } catch (e) {
          useUiStore.getState().clearPendingSplit();
          notifyError('Failed to split pane', explainToolSpawnError('shell', e));
        }
      })();
    },
    [spawnShell, visibleTabsRef, areaRef],
  );
}
