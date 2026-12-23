import { TabId } from '../types';

/**
 * The split-pane model: one group of tabs shown side by side along a single
 * axis, with the focused pane holding the keyboard.
 *
 * A flat list along one axis, not a tree — for a workload of two or three panes, a tree buys
 * arbitrary nesting at the cost of recursive layout, per-node resize arithmetic, and a focus
 * order that no longer matches reading order.
 *
 * Invariant: the stored list is either **empty** (no split) or holds **two
 * or more** panes. A one-element list is never stored — `prunePanes`
 * collapses to empty instead. Callers may read `panes.length > 1` as "is split".
 */

export type SplitDirection = 'row' | 'column';

export interface SplitPane {
  tabId: TabId;
  /** Relative size weight within the group — only ratios between panes matter. */
  flex: number;
}

/**
 * Hard cap on simultaneous panes — the most the WebGL budget can serve.
 *
 * Each pane holds its own WebGL context, and WKWebView evicts the oldest live
 * context past `WEBGL_CONTEXT_CEILING`. Since hidden panes' contexts are
 * budgeted and released on demand rather than merely timed out, the cap only
 * has to leave the grace pool room to shrink into: `splitPanes.test.ts`
 * asserts a full split fits inside `WEBGL_LIVE_CEILING`, not just under the
 * platform ceiling.
 *
 * This is the ceiling of the ceiling. What a given window actually allows is
 * `splitPaneCeiling`, which is smaller when the panes would not be usable.
 */
export const MAX_SPLIT_PANES = 6;

/**
 * Narrowest (or shortest) pane the split action will create, in CSS pixels.
 *
 * A pane under roughly 40 columns or 10 rows is not a terminal anyone can
 * work in, so the action refuses rather than producing them — the same
 * judgement `MIN_PANE_FRACTION` applies to a divider drag, made once at the
 * point the pane is added.
 */
export const MIN_PANE_PX: Record<SplitDirection, number> = { row: 320, column: 180 };

/**
 * How many panes `extentPx` along `direction` actually has room for.
 *
 * Clamped to `MAX_SPLIT_PANES` (the WebGL budget) and to 2 (a split is at
 * least a pair, or it is not a split). A non-positive or non-finite extent
 * means the terminal area has not been measured — jsdom, or a split fired
 * before first layout — and an unmeasured window restricts nothing.
 */
export function splitPaneCeiling(extentPx: number, direction: SplitDirection): number {
  if (!Number.isFinite(extentPx) || extentPx <= 0) return MAX_SPLIT_PANES;
  const min = MIN_PANE_PX[direction];
  // n panes cost n minimums plus the n-1 dividers between them.
  const fits = Math.floor((extentPx + DIVIDER_PX) / (min + DIVIDER_PX));
  return Math.min(MAX_SPLIT_PANES, Math.max(2, fits));
}

/** Thickness of the draggable divider between two panes, in CSS pixels. */
export const DIVIDER_PX = 4;

/** Smallest share of the group a pane may be dragged down to. */
const MIN_PANE_FRACTION = 0.08;

/** Geometry of one pane (or divider) along the split axis, as CSS lengths. */
export interface PaneGeometry {
  /** Distance from the container's leading edge. */
  offset: string;
  /** Extent along the split axis. */
  size: string;
}

/** Each pane's share of the group, normalised to sum to 1. */
function fractions(panes: SplitPane[]): number[] {
  const total = panes.reduce((sum, pane) => sum + Math.max(pane.flex, 0), 0);
  // Degenerate total (every weight zero/negative) can only be a corrupted
  // write; fall back to an even split rather than NaN.
  if (total <= 0) return panes.map(() => 1 / panes.length);
  return panes.map((pane) => Math.max(pane.flex, 0) / total);
}

// Six decimals is below a subpixel at any display size; keeps calc() strings
// (and tests asserting on them) free of float dust.
const round = (value: number): number => Number(value.toFixed(6));

/**
 * Which panes are actually on screen right now.
 *
 * Filters the stored list against tabs the tab strip is showing — a pane's
 * tab can close, or drop out of view on a project switch. Always includes
 * `activeTabId`: if the split didn't survive filtering, the focused tab
 * fills the area alone.
 */
export function resolveSplitPanes(
  panes: SplitPane[],
  activeTabId: TabId | null,
  visibleTabs: TabId[],
): SplitPane[] {
  if (activeTabId === null) return [];
  const visible = new Set(visibleTabs);
  const kept = panes.filter((pane) => visible.has(pane.tabId));
  if (kept.length < 2 || !kept.some((pane) => pane.tabId === activeTabId)) {
    return [{ tabId: activeTabId, flex: 1 }];
  }
  return kept;
}

/**
 * Which tabs a keystroke typed into `activeTabId` should reach.
 *
 * Normally just the focused tab. With broadcast on (tmux's
 * `synchronize-panes`), every pane on screen.
 *
 * Derived from `resolveSplitPanes`, not the stored list: broadcasting into a
 * pane the user can't see would put text into a terminal they can't watch.
 *
 * `activeTabId` is always first in the result, so an in-order write still
 * delivers to the focused pane first.
 */
export function inputTargets(
  panes: SplitPane[],
  activeTabId: TabId | null,
  visibleTabs: TabId[],
  broadcast: boolean,
): TabId[] {
  if (activeTabId === null) return [];
  if (!broadcast) return [activeTabId];
  const resolved = resolveSplitPanes(panes, activeTabId, visibleTabs).map((pane) => pane.tabId);
  return [activeTabId, ...resolved.filter((id) => id !== activeTabId)];
}

/**
 * Add `tabId` as a new pane immediately after the pane holding `anchorTabId`.
 *
 * The new pane takes half the anchor's share, so splitting never disturbs
 * sizes dragged elsewhere in the group. Returns `panes` unchanged if the tab
 * is already a pane, the cap is reached, or there's nothing to split against.
 */
export function addPane(
  panes: SplitPane[],
  anchorTabId: TabId,
  tabId: TabId,
  max: number = MAX_SPLIT_PANES,
): SplitPane[] {
  if (anchorTabId === tabId) return panes;
  const base = panes.length > 1 ? panes : [{ tabId: anchorTabId, flex: 1 }];
  if (base.some((pane) => pane.tabId === tabId)) return panes;
  if (base.length >= max) return panes;

  const anchorIndex = base.findIndex((pane) => pane.tabId === anchorTabId);
  // Anchor outside the group: focus moved elsewhere; append is the only
  // non-arbitrary placement.
  const index = anchorIndex >= 0 ? anchorIndex : base.length - 1;
  const half = base[index].flex / 2;
  const next = base.map((pane, i) => (i === index ? { ...pane, flex: half } : pane));
  next.splice(index + 1, 0, { tabId, flex: half });
  return next;
}

/**
 * Is `tabId` rendered right now?
 *
 * True for the focused tab, and for every tab holding a pane while a split is
 * up. Asked by the unread marker, whose question is whether the user could
 * have seen the session finish.
 */
export function isTabOnScreen(
  tabId: TabId,
  activeTabId: TabId | null,
  panes: SplitPane[],
): boolean {
  return tabId === activeTabId || panes.some((pane) => pane.tabId === tabId);
}

/**
 * The session ids a person can currently see, for the backend's idle reaper.
 *
 * Focused tab plus every pane, filtered to AI sessions (a tab id is a session
 * id when positive, `-terminal_id` when negative — a supporting shell is
 * never reaped). Empty when the window is not frontmost: "which tabs are
 * selected" and "which panes is somebody looking at" are different
 * questions, and the reaper needs the second.
 *
 * Sorted so reordering panes doesn't look like a change to a caller that
 * dedupes these before sending.
 */
export function onScreenSessionIds(
  activeTabId: TabId | null,
  panes: SplitPane[],
  frontmost: boolean,
): number[] {
  if (!frontmost) return [];
  const ids = new Set<number>();
  if (activeTabId !== null && activeTabId > 0) ids.add(activeTabId);
  for (const pane of panes) if (pane.tabId > 0) ids.add(pane.tabId);
  return [...ids].sort((a, b) => a - b);
}

/**
 * Drop panes whose tabs are gone, collapsing the split when fewer than two
 * survive. Returns the same reference when nothing was removed, so a store
 * write can be skipped.
 */
export function prunePanes(panes: SplitPane[], removed: Iterable<TabId>): SplitPane[] {
  if (panes.length === 0) return panes;
  const gone = new Set(removed);
  const kept = panes.filter((pane) => !gone.has(pane.tabId));
  if (kept.length === panes.length) return panes;
  return kept.length > 1 ? kept : [];
}

/**
 * Load `toTabId` into the pane currently holding `fromTabId`, keeping its size.
 *
 * What clicking a tab in the strip means while a split is up: the tab
 * replaces the focused pane's contents rather than tearing the split down. A
 * tab already on screen elsewhere is left alone — the caller only needs to
 * move focus to it.
 */
export function replacePaneTab(
  panes: SplitPane[],
  fromTabId: TabId | null,
  toTabId: TabId,
): SplitPane[] {
  if (panes.length < 2) return panes;
  if (panes.some((pane) => pane.tabId === toTabId)) return panes;
  const index = panes.findIndex((pane) => pane.tabId === fromTabId);
  const target = index >= 0 ? index : 0;
  return panes.map((pane, i) => (i === target ? { ...pane, tabId: toTabId } : pane));
}

/**
 * The tab `delta` panes away from the focused one, wrapping at both ends, or
 * `null` when there is no split to move within.
 */
export function adjacentPaneTab(
  panes: SplitPane[],
  activeTabId: TabId | null,
  delta: number,
): TabId | null {
  if (panes.length < 2) return null;
  const index = panes.findIndex((pane) => pane.tabId === activeTabId);
  if (index < 0) return panes[0].tabId;
  const n = panes.length;
  return panes[(((index + delta) % n) + n) % n].tabId;
}

/**
 * Move the divider after pane `dividerIndex` by `deltaFraction` of the whole
 * group, taking from one neighbour and giving to the other.
 *
 * Only the two adjacent panes change. Both are clamped to `MIN_PANE_FRACTION`
 * so a pane can never be dragged to zero width, losing its divider.
 */
export function resizePanePair(
  panes: SplitPane[],
  dividerIndex: number,
  deltaFraction: number,
  min: number = MIN_PANE_FRACTION,
): SplitPane[] {
  if (dividerIndex < 0 || dividerIndex + 1 >= panes.length) return panes;
  const total = panes.reduce((sum, pane) => sum + Math.max(pane.flex, 0), 0);
  if (total <= 0) return panes;

  const share = fractions(panes);
  const pairSum = share[dividerIndex] + share[dividerIndex + 1];
  // Two minima do not fit in the pair — any move would violate one of them.
  if (pairSum < min * 2) return panes;
  const first = Math.min(Math.max(share[dividerIndex] + deltaFraction, min), pairSum - min);

  return panes.map((pane, i) => {
    if (i === dividerIndex) return { ...pane, flex: round(first * total) };
    if (i === dividerIndex + 1) return { ...pane, flex: round((pairSum - first) * total) };
    return pane;
  });
}

/**
 * Which pane (if any) a zoom request actually applies to.
 *
 * Zoom is meaningless outside a split, and meaningless for a pane that has
 * scrolled out of the split (project switch, tab closed) — rather than
 * clearing `zoomedTabId` from every path that can produce those, callers
 * derive "on screen and zoomed" from this each render, so a stale id is
 * simply inert instead of a state to keep in step.
 */
export function effectiveZoom(panes: SplitPane[], zoomedTabId: TabId | null): TabId | null {
  if (zoomedTabId === null || panes.length < 2) return null;
  return panes.some((pane) => pane.tabId === zoomedTabId) ? zoomedTabId : null;
}

/**
 * Where each pane sits along the split axis.
 *
 * Dividers occupy real pixels, so panes share `100% - (n-1) * dividerPx`, and
 * each pane's offset carries the dividers before it. Exact at both ends: pane
 * 0 starts at 0, the last pane ends at 100%, no rounding slack.
 */
export function paneGeometry(panes: SplitPane[], dividerPx: number = DIVIDER_PX): PaneGeometry[] {
  if (panes.length === 0) return [];
  if (panes.length === 1) return [{ offset: '0px', size: '100%' }];

  const gaps = (panes.length - 1) * dividerPx;
  const share = fractions(panes);
  let cumulative = 0;
  return share.map((fraction, i) => {
    const offset = `calc((100% - ${gaps}px) * ${round(cumulative)} + ${i * dividerPx}px)`;
    cumulative += fraction;
    return { offset, size: `calc((100% - ${gaps}px) * ${round(fraction)})` };
  });
}

/**
 * Where each divider sits — one fewer than the panes, divider `i` between pane
 * `i` and pane `i + 1`, flush against both.
 */
export function dividerGeometry(
  panes: SplitPane[],
  dividerPx: number = DIVIDER_PX,
): PaneGeometry[] {
  if (panes.length < 2) return [];

  const gaps = (panes.length - 1) * dividerPx;
  const share = fractions(panes);
  const out: PaneGeometry[] = [];
  let cumulative = 0;
  for (let i = 0; i < panes.length - 1; i += 1) {
    cumulative += share[i];
    out.push({
      offset: `calc((100% - ${gaps}px) * ${round(cumulative)} + ${i * dividerPx}px)`,
      size: `${dividerPx}px`,
    });
  }
  return out;
}
