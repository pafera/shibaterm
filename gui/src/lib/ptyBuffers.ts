// Buffer for PTY chunks arriving between the `pty_output` event firing and
// a TerminalTab mounting its xterm write callback. Outside the Zustand+Immer
// store — Immer's structural-sharing tax on every append measurably costs
// render-thread CPU under heavy PTY traffic. Drained and discarded once at
// mount, so a plain Map is the right shape.
const buffers = new Map<number, Uint8Array[]>();

// Running byte total per tab, kept in lockstep with `buffers` so the cap check
// in appendPtyChunk stays O(1) amortized instead of re-summing on every append.
const bufferedBytes = new Map<number, number>();

// Hard cap on bytes retained per tab. A never-mounted TerminalTab would
// otherwise accumulate every pty_output chunk for the process's life — an
// unbounded leak that gets WebKit to memory-kill WebContent. Once mounted,
// xterm's own scrollback cap discards the rest anyway. 2 MB is far more
// than any spawn→mount catch-up gap needs.
export const MAX_BUFFERED_BYTES_PER_TAB = 2_000_000;

// Tabs THIS window has open — the only ones it retains bytes for. `null`
// means "not wired up yet" and buffers everything (unit tests, moments
// before the first store update).
//
// Backend routes `pty_output` per window, but registration is an async IPC call, so an
// unclaimed tab is still broadcast; this gate stops *other* windows retaining those bytes.
// Must be fed synchronously (see `setOpenTabs`) — an effect-driven update would lag `openTab`
// by a frame, and a new session's first bytes land in that gap.
let openTabs: Set<number> | null = null;

// Tabs a spawn is in flight for — not open yet, but bytes must still be
// kept. Refcounted: a double-click resume runs two spawns for the same tab,
// and the first one failing must not retire the second's still-live claim.
//
// Every spawn path invokes the backend before opening the tab, so the gate
// above is shut for the whole round trip — a process that greets its
// terminal immediately (a shell prompt, an AI CLI restoring a conversation)
// would otherwise have that output dropped. An explicit claim, not a grace
// period, so this window only retains bytes for tabs it will show. See
// `spawnPtyForTab` in `lib/ptySpawn.ts`, the only intended caller.
const expectedTabs = new Map<number, number>();

/**
 * Declare this window's open tabs. Drops buffered bytes for tabs no longer
 * open — the one place a closed-and-forgotten tab's buffer would survive.
 */
export function setOpenTabs(tabIds: Iterable<number>): void {
  openTabs = new Set(tabIds);
  // A tab that has opened is no longer merely expected; clearing here (not at
  // the spawn call site) keeps the claim ending exactly when it arrives.
  for (const tabId of openTabs) expectedTabs.delete(tabId);
  for (const tabId of buffers.keys()) {
    if (!openTabs.has(tabId) && !expectedTabs.has(tabId)) deletePtyBuffer(tabId);
  }
}

/**
 * Retain `tabId`'s bytes through a spawn that has not opened its tab yet.
 *
 * An already-open tab needs no claim — one would never clear, since
 * `setOpenTabs` retires a claim only when the tab it stood in for arrives.
 * Resuming a dormant session (pane mounted and waiting) is that case; a stale
 * claim would keep buffering for a tab long after it closed.
 */
export function expectTab(tabId: number): void {
  if (openTabs?.has(tabId)) return;
  expectedTabs.set(tabId, (expectedTabs.get(tabId) ?? 0) + 1);
}

/**
 * Abandon one claim made by {@link expectTab} — that spawn failed, so it
 * has nothing more to drain. Only drops the buffer once every claim on the
 * tab has been abandoned; a concurrent spawn's claim keeps it alive.
 */
export function stopExpectingTab(tabId: number): void {
  const count = expectedTabs.get(tabId);
  if (count === undefined) return;
  if (count > 1) {
    expectedTabs.set(tabId, count - 1);
    return;
  }
  expectedTabs.delete(tabId);
  if (openTabs !== null && !openTabs.has(tabId)) deletePtyBuffer(tabId);
}

/**
 * Buffer `data` for `tabId` if this window actually owns it. Returns whether
 * it was retained — a window with neither an open nor an expected claim on
 * the tab discards it. Credit is granted either way; see `deliverPtyChunkSafely`.
 */
export function appendPtyChunk(tabId: number, data: Uint8Array): boolean {
  if (openTabs !== null && !openTabs.has(tabId) && !expectedTabs.has(tabId)) return false;
  const chunks = buffers.get(tabId);
  if (chunks) {
    chunks.push(data);
    let bytes = (bufferedBytes.get(tabId) ?? 0) + data.length;
    // Evict oldest chunks until under the cap, but always keep the most
    // recent one even if it alone exceeds the cap — can't split it, and a
    // later mount's scrollback cap trims it.
    while (bytes > MAX_BUFFERED_BYTES_PER_TAB && chunks.length > 1) {
      bytes -= chunks.shift()!.length;
    }
    bufferedBytes.set(tabId, bytes);
  } else {
    buffers.set(tabId, [data]);
    bufferedBytes.set(tabId, data.length);
  }
  return true;
}

export function drainPtyChunks(tabId: number): Uint8Array[] {
  const chunks = buffers.get(tabId);
  if (!chunks) return [];
  buffers.delete(tabId);
  bufferedBytes.delete(tabId);
  return chunks;
}

export function deletePtyBuffer(tabId: number): void {
  buffers.delete(tabId);
  bufferedBytes.delete(tabId);
}

// Test-only: clear all buffers between test cases. Not exported via index;
// import directly when needed.
export function _resetForTest(): void {
  buffers.clear();
  bufferedBytes.clear();
  expectedTabs.clear();
  openTabs = null;
}
