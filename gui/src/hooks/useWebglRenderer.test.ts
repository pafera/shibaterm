import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { Terminal } from '@xterm/xterm';

const h = vi.hoisted(() => ({
  logged: [] as Array<Record<string, unknown>>,
  /** How many addons have been constructed — one per real GL context. */
  built: 0,
  /** The most recently registered `onContextLoss` callback, for tests to fire by hand. */
  lastContextLossHandler: null as (() => void) | null,
}));

// The real addon builds a WebGL context, which jsdom has no implementation of.
// None of what it does matters here — these tests are about the listener and
// counter bookkeeping the hook wraps around it.
vi.mock('@xterm/addon-webgl', () => ({
  WebglAddon: class {
    constructor() {
      h.built += 1;
    }
    onContextLoss(cb: () => void) {
      h.lastContextLossHandler = cb;
    }
    dispose() {}
  },
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string, args?: { payload?: string }) => {
    if (cmd === 'log_diagnostic' && args?.payload) h.logged.push(JSON.parse(args.payload));
  }),
}));

import { useWebglRenderer, WEBGL_GRACE_MS, WEBGL_LIVE_CEILING } from './useWebglRenderer';
import { WEBGL_CONTEXT_CEILING } from '../lib/mountedTabs';

/** A pane's DOM: the hook finds the GL canvas by this exact selector. */
function makeContainer(): { container: HTMLDivElement; canvas: HTMLCanvasElement } {
  const container = document.createElement('div');
  const screen = document.createElement('div');
  screen.className = 'xterm-screen';
  const canvas = document.createElement('canvas');
  screen.appendChild(canvas);
  container.appendChild(screen);
  return { container, canvas };
}

/** Only the surface `attach` touches. */
const fakeTerminal = {
  loadAddon() {},
  buffer: { active: { length: 0 } },
} as unknown as Terminal;

function mount(
  container: HTMLDivElement,
  tabId = 1,
  visibleRef: { current: boolean } = { current: true },
) {
  return renderHook(() =>
    useWebglRenderer(tabId, { current: fakeTerminal }, { current: container }, visibleRef),
  ).result;
}

const restoredEvents = () => h.logged.filter((l) => l.event === 'context_restored');

describe('useWebglRenderer', () => {
  beforeEach(() => {
    h.logged = [];
    h.built = 0;
    h.lastContextLossHandler = null;
  });

  it('reuses the context when a pane comes back inside its grace window', async () => {
    // The whole point of the window. Re-attaching rebuilds the glyph atlas —
    // 10-40 ms inside a layout effect — and the switch a user makes most often
    // is straight back to the tab they just left.
    vi.useFakeTimers();
    try {
      const { container } = makeContainer();
      const result = mount(container, 900);
      act(() => result.current.attach());
      expect(h.built).toBe(1);

      for (let i = 0; i < 5; i++) {
        act(() => result.current.disposeAfterGrace());
        act(() => {
          vi.advanceTimersByTime(WEBGL_GRACE_MS / 2);
        });
        act(() => result.current.attach());
      }
      expect(h.built).toBe(1);

      // Left alone past the window, it does go.
      act(() => result.current.disposeAfterGrace());
      act(() => {
        vi.advanceTimersByTime(WEBGL_GRACE_MS + 1);
      });
      act(() => result.current.attach());
      expect(h.built).toBe(2);
      act(() => result.current.dispose());
    } finally {
      vi.useRealTimers();
    }
  });

  it('never lets held contexts push the live count past the budget', async () => {
    // The grace window holds contexts for panes that are NOT on screen, which
    // is precisely the behaviour that used to blank background tabs once
    // WKWebView started evicting past its ceiling. A user cycling through tabs
    // faster than the window expires must release the oldest, not stack another.
    vi.useFakeTimers();
    const results: Array<ReturnType<typeof mount>> = [];
    try {
      const overflow = WEBGL_LIVE_CEILING + 5;
      for (let i = 0; i < overflow; i++) {
        const { container } = makeContainer();
        const result = mount(container, 1000 + i);
        results.push(result);
        act(() => result.current.attach());
        // Switched away from immediately, and no timer is allowed to expire.
        act(() => result.current.disposeAfterGrace());
      }

      const { container, canvas } = makeContainer();
      const last = mount(container, 2000);
      results.push(last);
      act(() => last.current.attach());
      canvas.dispatchEvent(new Event('webglcontextrestored'));
      await act(async () => {});

      const events = restoredEvents();
      const live = events[events.length - 1].liveWebglContexts as number;
      expect(live).toBeLessThanOrEqual(WEBGL_LIVE_CEILING);
    } finally {
      results.forEach((r) => act(() => r.current.dispose()));
      vi.useRealTimers();
    }
  });

  it('keeps the budget under the platform ceiling it exists for', () => {
    // Derived, not kept in step by hand.
    expect(WEBGL_LIVE_CEILING).toBeLessThan(WEBGL_CONTEXT_CEILING);
    expect(WEBGL_LIVE_CEILING).toBeGreaterThan(0);
  });

  it('reports a context restore once per attached pane', async () => {
    const { container, canvas } = makeContainer();
    const result = mount(container);
    act(() => result.current.attach());

    canvas.dispatchEvent(new Event('webglcontextrestored'));
    await act(async () => {});

    expect(restoredEvents()).toHaveLength(1);
    act(() => result.current.dispose());
  });

  it('does not stack a listener per show/hide cycle', async () => {
    // The canvas belongs to the xterm instance, not to the addon, so it
    // survives every dispose. A listener left bound to it turns one restore
    // event into N identical IPC invokes — one per tab switch since mount.
    const { container, canvas } = makeContainer();
    const result = mount(container);
    for (let i = 0; i < 4; i++) {
      act(() => result.current.attach());
      act(() => result.current.dispose());
    }
    act(() => result.current.attach());

    canvas.dispatchEvent(new Event('webglcontextrestored'));
    await act(async () => {});

    expect(restoredEvents()).toHaveLength(1);
    act(() => result.current.dispose());
  });

  it('stops reporting restores for a pane it has disposed', async () => {
    const { container, canvas } = makeContainer();
    const result = mount(container);
    act(() => result.current.attach());
    act(() => result.current.dispose());

    canvas.dispatchEvent(new Event('webglcontextrestored'));
    await act(async () => {});

    expect(restoredEvents()).toEqual([]);
  });

  it('stays idempotent under a repeated dispose', async () => {
    // Both the hide path and the unmount cleanup call dispose, so a second call
    // has to be a no-op — a double decrement would understate the live-context
    // count that the WKWebView ~16-context ceiling is diagnosed from. Compared
    // against the same pane's first attach rather than against zero, since the
    // count is global to the module.
    const { container, canvas } = makeContainer();
    const result = mount(container);
    act(() => result.current.attach());
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    await act(async () => {});

    act(() => result.current.dispose());
    act(() => result.current.dispose());
    act(() => result.current.attach());
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    await act(async () => {});

    const [first, second] = restoredEvents();
    expect(second.liveWebglContexts).toBe(first.liveWebglContexts);
    act(() => result.current.dispose());
  });

  it('reattaches on the next frame after a context loss while still visible', async () => {
    const { container } = makeContainer();
    const visibleRef = { current: true };
    const result = mount(container, 4001, visibleRef);
    act(() => result.current.attach());
    expect(h.built).toBe(1);

    act(() => h.lastContextLossHandler?.());
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    });
    expect(h.built).toBe(2);
    act(() => result.current.dispose());
  });

  it('does not reattach after a context loss on a pane that is now hidden', async () => {
    const { container } = makeContainer();
    const visibleRef = { current: true };
    const result = mount(container, 4002, visibleRef);
    act(() => result.current.attach());
    expect(h.built).toBe(1);

    visibleRef.current = false;
    act(() => h.lastContextLossHandler?.());
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    });
    expect(h.built).toBe(1);
  });
});
