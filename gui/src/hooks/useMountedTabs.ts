import { useEffect, useMemo, useState } from 'react';
import { TabId } from '../types';
import { computeMountedTabs, mountedTabCap } from '../lib/mountedTabs';
import { scrollbackLines } from '../lib/scrollback';
import { useDomainStore } from '../stores/domain';
import { pruneWriteFailures } from '../lib/terminalIo';

/**
 * Which `TerminalTab`s should be mounted right now, capped by LRU.
 *
 * Recency lives in component state, not a store, since nothing outside this
 * derivation reads it. At or under the cap the result is `activeTabs` **by
 * reference**, so the common case is byte-identical to "mount everything".
 *
 * Over the cap, least-recently-active tabs unmount; the active tab is never evicted. An
 * evicted tab rehydrates from `ptyBuffers` on remount, losing only its pre-eviction
 * scrollback.
 *
 * Cap tracks the user's scrollback setting rather than a fixed constant:
 * raising scrollback lowers how many tabs may hold one. See `mountedTabCap`.
 *
 * `paneTabIds` are exempt from eviction — on screen right now, and a
 * non-focused split pane carries no recency to protect it.
 */
export function useMountedTabs(
  activeTabs: TabId[],
  activeTabId: TabId | null,
  paneTabIds: TabId[] = [],
): TabId[] {
  const [recency, setRecency] = useState<TabId[]>([]);
  const configuredScrollback = useDomainStore((s) => s.appearance.scrollback_lines);
  const cap = mountedTabCap(scrollbackLines(configuredScrollback));

  useEffect(() => {
    if (activeTabId === null) return;
    setRecency((prev) =>
      // Bail on the already-most-recent case so re-selecting the same tab
      // doesn't allocate a new array and re-run the memo below.
      prev[0] === activeTabId ? prev : [activeTabId, ...prev.filter((id) => id !== activeTabId)],
    );
  }, [activeTabId]);

  // Drop recency entries for tabs that closed. Without this the list grows
  // for the session lifetime — a small leak per closed tab, but the same
  // shape as the write-failure leak fixed below. `terminalIo`'s
  // `reportedWriteFailures` follows the same reconciliation.
  useEffect(() => {
    const live = new Set(activeTabs);
    setRecency((prev) => {
      let changed = false;
      const kept: TabId[] = [];
      for (const id of prev) {
        if (live.has(id)) kept.push(id);
        else changed = true;
      }
      return changed ? kept : prev;
    });
    pruneWriteFailures(activeTabs as readonly number[]);
  }, [activeTabs]);

  // Keyed on the pane ids' *contents*, not array identity: `panes` is rebuilt
  // on every layout change (resize drag, focus move), which would otherwise
  // re-run the mount computation for the same set of tabs.
  const paneKey = paneTabIds.join(',');

  return useMemo(
    () => computeMountedTabs(activeTabs, activeTabId, recency, cap, paneTabIds),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `paneKey` stands in for `paneTabIds`
    [activeTabs, activeTabId, recency, cap, paneKey],
  );
}
