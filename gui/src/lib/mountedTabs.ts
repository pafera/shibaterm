import { TabId } from '../types';

/**
 * Live WebGL contexts WKWebView keeps before evicting the oldest — an observed platform limit,
 * not a choice. Exported for `mountedTabs.test.ts` to check the caps below against it.
 */
export const WEBGL_CONTEXT_CEILING = 16;

// Cap on mounted <TerminalTab>s. App.tsx never unmounts tabs (display:none,
// to preserve xterm.js scrollback), so each pins a row buffer and enough
// open tabs OOM-kills WebContent. 12 stays under the memory bound and
// WEBGL_CONTEXT_CEILING with margin.
export const MAX_MOUNTED_TERMINALS = 12;

/**
 * Total scrollback rows the mounted set may pin. Mount cap and scrollback setting multiply, so
 * bounding only one lets a raised scrollback reintroduce the WKWebView memory kill; bounding
 * the product doesn't. 120,000 rows ≈ 173 MB worst case at 120 columns, matching the default
 * 10,000-line × 12-tab install.
 */
export const MOUNTED_SCROLLBACK_BUDGET_LINES = 120_000;

/**
 * At least this many tabs stay mounted regardless of scrollback: a split can
 * show up to four panes, all of which must be mounted, so the budget must
 * never squeeze below that.
 */
export const MIN_MOUNTED_TERMINALS = 4;

/** How many tabs may stay mounted, given the effective per-tab scrollback — derived rather than kept in step with the constants above. */
export function mountedTabCap(effectiveScrollbackLines: number): number {
  // A non-finite input (undefined/NaN from a config that hasn't loaded yet,
  // or a fixture missing the field) must not divide into NaN and squeeze the
  // cap to zero mounted panes.
  if (!Number.isFinite(effectiveScrollbackLines) || effectiveScrollbackLines <= 0) {
    return MAX_MOUNTED_TERMINALS;
  }
  const affordable = Math.floor(MOUNTED_SCROLLBACK_BUDGET_LINES / effectiveScrollbackLines);
  return Math.min(MAX_MOUNTED_TERMINALS, Math.max(MIN_MOUNTED_TERMINALS, affordable));
}

/**
 * Decide which open tabs should be mounted, given an LRU recency ordering.
 *
 * Under `max`, returns `activeTabs` unchanged (same reference). Over the cap,
 * keeps the `max` most-recently-active tabs: active tab first (never
 * evicted), then `pinned` (split panes with no recency of their own), then
 * LRU. Result preserves `activeTabs` order so React keying by tabId doesn't
 * remount survivors.
 *
 * @param activeTabs  all open tab ids, in tab-strip order
 * @param activeTabId the currently-focused tab (must always stay mounted)
 * @param recency     tab ids most-recently-active first (unknown/closed ids ignored)
 * @param max         how many tabs may stay mounted at once
 * @param pinned      tabs that must survive eviction regardless of recency
 */
export function computeMountedTabs(
  activeTabs: TabId[],
  activeTabId: TabId | null,
  recency: TabId[],
  max: number = MAX_MOUNTED_TERMINALS,
  pinned: TabId[] = [],
): TabId[] {
  // Common case: under the cap → mount everything, identical to legacy behavior.
  if (activeTabs.length <= max) return activeTabs;

  const open = new Set(activeTabs);
  const ranked: TabId[] = [];

  // 1. Active tab first — it is never evicted.
  if (activeTabId !== null && open.has(activeTabId)) ranked.push(activeTabId);
  // 2. Then anything pinned (the other split panes).
  for (const id of pinned) {
    if (open.has(id) && !ranked.includes(id)) ranked.push(id);
  }
  // 3. Then most-recently-active open tabs.
  for (const id of recency) {
    if (open.has(id) && !ranked.includes(id)) ranked.push(id);
  }
  // 4. Finally any open tabs never activated (e.g. restored at startup before
  //    the user has focused them) so we deterministically fill up to the cap.
  for (const id of activeTabs) {
    if (!ranked.includes(id)) ranked.push(id);
  }

  const keep = new Set(ranked.slice(0, max));
  // Return in tab-strip order so keys stay positionally stable.
  return activeTabs.filter((id) => keep.has(id));
}
