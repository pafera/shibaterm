import { useCallback, useRef } from 'react';
import { Terminal } from '@xterm/xterm';
import { WebglAddon } from '@xterm/addon-webgl';
import { logDiagnostic } from '../lib/diagnosticLog';
import { WEBGL_CONTEXT_CEILING } from '../lib/mountedTabs';
import { MAX_SPLIT_PANES } from '../lib/splitPanes';

/**
 * How long a hidden pane keeps its WebGL context before it's torn down.
 *
 * Disposing on sight meant every tab switch paid a full glyph-atlas
 * re-rasterization (10-40 ms jank), even for the common switch-back-in-a-
 * second case. Context is cheap to hold, expensive to rebuild, so the pane
 * keeps it long enough to cover a switch-and-come-back and no longer.
 */
export const WEBGL_GRACE_MS = 10_000;

/**
 * Total live contexts (on-screen + held in grace) this module ever allows.
 *
 * WKWebView evicts the oldest context past [`WEBGL_CONTEXT_CEILING`], which
 * is what turned background tabs blank-black — holding contexts for hidden
 * panes is exactly that behaviour, so the hold is budgeted, not merely timed:
 * cycling tabs faster than the grace window releases the oldest held context
 * instead of stacking another.
 *
 * Derived from the ceiling less a full split's headroom, so a four-pane
 * layout can always attach without racing a pending release.
 */
export const WEBGL_LIVE_CEILING = WEBGL_CONTEXT_CEILING - MAX_SPLIT_PANES;

// Live WebGL contexts across all mounted tabs. Only *visible* tabs attach a
// WebglAddon (disposed the moment hidden), so a healthy count is panes on
// screen (1 normally, at most MAX_SPLIT_PANES split) — NOT the open-tab
// count. Module-level, not a ref, since the budget spans panes, not one.
let liveWebglContexts = 0;

/**
 * Hidden panes still holding a context, oldest first (`Map` insertion order
 * makes the eviction below LRU). Module-level: the budget belongs to the
 * webview, not to any one pane, so the pane giving up a context is usually
 * not the one asking for one.
 */
const graceHeld = new Map<number, { timer: number; release: () => void }>();

/**
 * Live and grace-held context counts. Exposed for the Diagnostics settings section. Reads two
 * module-level numbers; allocates nothing.
 */
export function webglContextStats(): { live: number; heldInGrace: number } {
  return { live: liveWebglContexts, heldInGrace: graceHeld.size };
}

/** Stop `tabId`'s pending release, if it has one. */
function cancelGrace(tabId: number): void {
  const held = graceHeld.get(tabId);
  if (!held) return;
  window.clearTimeout(held.timer);
  graceHeld.delete(tabId);
}

/**
 * Release held contexts, oldest first, until live count is back inside
 * [`WEBGL_LIVE_CEILING`]. Called before every attach and after every
 * deferral, so the budget is enforced, not just usually respected.
 */
function trimGraceHeld(): void {
  for (const [tabId, held] of graceHeld) {
    if (liveWebglContexts <= WEBGL_LIVE_CEILING) return;
    window.clearTimeout(held.timer);
    graceHeld.delete(tabId);
    held.release();
  }
}

// The only observable place in a release WKWebView build. Live-context count and a DOM canvas
// tally ride along for cross-checking.
function logWebglEvent(event: string, extra: Record<string, unknown>): void {
  logDiagnostic(event, {
    liveWebglContexts,
    canvasCount: document.querySelectorAll('canvas').length,
    ...extra,
  });
}

/**
 * Attach/detach a pane's WebGL renderer, keeping the live-context count
 * honest.
 *
 * Caller decides *when* to call `dispose` vs `disposeAfterGrace`, since only
 * it knows if the pane is on screen: off-screen wants the grace window,
 * unmounting wants its context back now.
 */
export function useWebglRenderer(
  tabId: number,
  terminalRef: React.RefObject<Terminal | null>,
  containerRef: React.RefObject<HTMLDivElement | null>,
  // Read at loss time, not capture time: a pane hidden after the addon was
  // attached must not reattach just because it was visible on mount.
  visibleRef: React.RefObject<boolean>,
) {
  const addonRef = useRef<WebglAddon | null>(null);
  const countedRef = useRef(false);
  // Scopes the `webglcontextrestored` listener to this attachment. The canvas
  // outlives any one attachment (belongs to xterm, not the addon), so without
  // an owner to abort, every hide/show cycle would stack another listener.
  const restoreListenerRef = useRef<AbortController | null>(null);

  // Idempotent via `countedRef`, so hide-path and unmount cleanup funneling
  // through here can't double-count or leak listeners. Disposing drops the
  // tab to xterm's DOM renderer — harmless while hidden (display:none).
  const dispose = useCallback(() => {
    cancelGrace(tabId);
    if (countedRef.current) {
      liveWebglContexts -= 1;
      countedRef.current = false;
    }
    restoreListenerRef.current?.abort();
    restoreListenerRef.current = null;
    const addon = addonRef.current;
    addonRef.current = null;
    if (addon) {
      try {
        addon.dispose();
      } catch {
        // Already disposed by xterm (e.g. on context loss) — nothing to do.
      }
    }
  }, [tabId]);

  /**
   * Give the pane's context up, but not yet — what a pane going off screen
   * calls. If it comes back before the window expires, `attach` cancels the
   * release and reuses the still-loaded addon. Otherwise, or if the budget
   * needs the slot sooner, the release runs.
   */
  const disposeAfterGrace = useCallback(() => {
    if (!addonRef.current) return;
    cancelGrace(tabId);
    const timer = window.setTimeout(() => {
      graceHeld.delete(tabId);
      dispose();
    }, WEBGL_GRACE_MS);
    graceHeld.set(tabId, { timer, release: dispose });
    trimGraceHeld();
  }, [tabId, dispose]);

  // Called only for on-screen panes, keeping live contexts at pane count — under the WKWebView
  // ceiling named once as WEBGL_CONTEXT_CEILING in `lib/mountedTabs.ts`.
  const attach = useCallback(() => {
    const terminal = terminalRef.current;
    const container = containerRef.current;
    // Before the early return: a pane shown again inside its grace window
    // still holds its addon — leaving the timer armed would tear down a pane
    // that's now on screen.
    cancelGrace(tabId);
    if (!terminal || !container || addonRef.current) return;
    const webgl = new WebglAddon();
    webgl.onContextLoss(() => {
      // Shouldn't fire with only visible panes holding contexts; if it does,
      // dispose and, if the pane is still on screen, reattach next frame —
      // otherwise the pane sits on the colourless DOM renderer until the
      // user tabs away and back.
      logWebglEvent('context_lost', {
        sessionId: tabId,
        bufferLines: terminal.buffer.active.length,
      });
      dispose();
      requestAnimationFrame(() => {
        if (visibleRef.current) attach();
      });
    });
    try {
      terminal.loadAddon(webgl);
      addonRef.current = webgl;
      liveWebglContexts += 1;
      countedRef.current = true;
      // After the increment, so a fast tab cycle releases the oldest held
      // context instead of pushing the total toward the ceiling.
      trimGraceHeld();
      // The addon only surfaces onContextLoss, not restoration. Listen to the
      // raw canvas event to distinguish transient loss from permanent — bound
      // to a controller `dispose` aborts, so its lifetime is this attachment's.
      const glCanvas = container.querySelector('.xterm-screen canvas');
      const restore = new AbortController();
      restoreListenerRef.current = restore;
      glCanvas?.addEventListener(
        'webglcontextrestored',
        () => {
          logWebglEvent('context_restored', { sessionId: tabId });
        },
        { signal: restore.signal },
      );
    } catch (e) {
      logWebglEvent('init_failed', { sessionId: tabId, detail: String(e) });
    }
  }, [tabId, dispose, terminalRef, containerRef, visibleRef]);

  return { attach, dispose, disposeAfterGrace };
}
