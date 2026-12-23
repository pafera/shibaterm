import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { Session } from '../types';

const h = vi.hoisted(() => ({
  /** Registered Tauri event handlers by name, so a test can fire one. */
  listeners: {} as Record<string, (event: { payload: unknown }) => void>,
  /** Every unlisten fn handed back, to assert teardown. */
  unlistens: [] as Array<() => void>,
  invokeCalls: [] as string[],
  /** The same calls with their payloads, for the routing assertions. */
  invokeArgs: [] as Array<{ cmd: string; args?: unknown }>,
  /** Set to park `listen` mid-flight, reproducing unmount-before-resolve. */
  deferListen: null as Promise<void> | null,
  /** Event name whose `listen()` registration should reject. */
  failListenFor: null as string | null,
  /** Command names whose `invoke` should reject. */
  failInvokeFor: new Set<string>(),
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (event: string, handler: (e: { payload: unknown }) => void) => {
    if (h.deferListen) await h.deferListen;
    if (h.failListenFor === event) throw new Error('event loop is gone');
    h.listeners[event] = handler;
    const unlisten = vi.fn(() => {
      delete h.listeners[event];
    });
    h.unlistens.push(unlisten);
    return unlisten;
  }),
}));
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string, args?: unknown) => {
    h.invokeCalls.push(cmd);
    h.invokeArgs.push({ cmd, args });
    if (h.failInvokeFor.has(cmd)) throw new Error('backend unavailable');
    // The hydration read has a return value the store writes wholesale, so the
    // mock has to answer it rather than resolve undefined.
    return cmd === 'list_session_activity' || cmd === 'list_stuck_sessions' ? {} : undefined;
  }),
  // `Channel` is a class the real module exports; the hook constructs one per
  // PTY subscription claim. A stub with a settable `onmessage` is enough — no
  // test here drives bytes through it, and the ones that assert on PTY delivery
  // use the `pty_output` event path, which is the transport an unclaimed tab
  // still uses in production.
  Channel: class {
    onmessage: ((data: unknown) => void) | null = null;
  },
}));

import {
  useTauriEvents,
  registerTerminal,
  terminalRegistry,
  terminalSnapshotRegistry,
  terminalFocusRegistry,
} from './useTauriEvents';
import { terminalBracketedPasteRegistry } from '../lib/terminalModes';
import { HEARTBEAT_STALE_FALLBACK_MS } from '../lib/runtimeConstants';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import { drainPtyChunks, _resetForTest } from '../lib/ptyBuffers';

// Derived, not restated. The staleness threshold is computed from the backend's
// idle cadence (`HEARTBEAT_STALE_FALLBACK_MS`), so a hardcoded "31 seconds"
// here silently stops testing staleness the moment that cadence is tuned —
// which is exactly what happened when the idle tick was lengthened after
// filesystem wake-ups made it safe to.
const PAST_THRESHOLD = HEARTBEAT_STALE_FALLBACK_MS + 1_000;
const INSIDE_THRESHOLD = HEARTBEAT_STALE_FALLBACK_MS - 1_000;

/** Fire a backend event at the hook, inside `act` so React state settles. */
function emit(event: string, payload: unknown) {
  act(() => {
    h.listeners[event]?.({ payload });
  });
}

/** Advance fake timers by `ms`, flushing the effects each tick schedules. */
function tick(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

/** Just the liveness pings — the hook also invokes `set_pty_subscriptions`. */
const heartbeats = () => h.invokeCalls.filter((cmd) => cmd === 'renderer_heartbeat');

/**
 * The `tabIds` of every `set_pty_subscriptions` call, from index `from`.
 *
 * The call also carries the window's PTY byte channel, which is a live object
 * with no stable identity — so the assertions match on the tab set, which is
 * the part these tests are about.
 */
const subscriptionTabIds = (from = 0) =>
  h.invokeArgs
    .slice(from)
    .filter((c) => c.cmd === 'set_pty_subscriptions')
    .map((c) => (c.args as { tabIds: number[] }).tabIds);

/**
 * The `sink` of every `set_pty_subscriptions` call, by identity.
 *
 * Distinct from {@link subscriptionTabIds} because the channel is the half that
 * must never repeat — see the freshness test below for what a re-sent one costs.
 */
const subscriptionSinks = () =>
  h.invokeArgs
    .filter((c) => c.cmd === 'set_pty_subscriptions')
    .map((c) => (c.args as { sink: unknown }).sink);

const banners = () => useUiStore.getState().inAppNotifications;
const bannerTitles = () => banners().map((n) => n.title);

/** A healthy beat: no errors, on the 2s active cadence. */
const healthyBeat = { ts: 0, error_count: 0, last_error: null, cadence_ms: 2_000 };

const session = (id: number, status: Session['status']): Session => ({
  id,
  project_id: 10,
  tool: 'claude-code',
  pane_id: null,
  pid: null,
  cwd: '/repos/x',
  bg_color: null,
  started_at: '2026-01-01T00:00:00Z',
  ended_at: null,
  status,
  external_id: null,
  title: null,
  exit_code: null,
  tab_position: id,
  auto_accept: false,
  input_tokens: 0,
  output_tokens: 0,
  cached_tokens: 0,
  cache_write_tokens: 0,
  subagent_tokens: 0,
  model: null,
  git_branch: null,
  git_head_start: null,
  parent_session_id: null,
  remote_host: null,
  fan_out_group: null,
  tags: null,
  transcript_missing: false,
  pending_approval: null,
});

/**
 * Mount the hook with `listen` already resolved, so the tests below can fire
 * events immediately. `listen` is async, and the registrations land in a
 * microtask the initial render does not await.
 */
async function mountHook() {
  const rendered = renderHook(() => useTauriEvents());
  await act(async () => {});
  return rendered;
}

describe('useTauriEvents', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    h.listeners = {};
    h.unlistens = [];
    h.invokeCalls = [];
    h.invokeArgs = [];
    h.deferListen = null;
    h.failListenFor = null;
    h.failInvokeFor = new Set();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    terminalRegistry.clear();
    _resetForTest();
    useUiStore.setState({
      inAppNotifications: [],
      activeTabId: null,
      selection: { kind: 'none' },
    });
    useDomainStore.setState({
      sessions: [],
      activeTabs: [],
      progressBySession: {},
      terminalActiveProcesses: {},
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('subscription lifecycle', () => {
    it('subscribes to every backend event stream it handles', async () => {
      await mountHook();
      expect(Object.keys(h.listeners).sort()).toEqual([
        'app_notification',
        'monitor_dead',
        'monitor_heartbeat',
        'notification_clicked',
        'prompt_queued',
        'pty_output',
        'session_activity_changed',
        'session_context_changed',
        'session_progress_updated',
        'session_reaped',
        'session_status_changed',
        'session_stuck_changed',
        'session_tags_updated',
        'session_title_updated',
        'terminal_active_process_updated',
      ]);
    });

    it('unsubscribes everything on unmount', async () => {
      const { unmount } = await mountHook();
      const registered = h.unlistens.length;
      expect(registered).toBeGreaterThan(0);
      unmount();
      expect(h.unlistens.every((fn) => vi.mocked(fn).mock.calls.length === 1)).toBe(true);
      expect(Object.keys(h.listeners)).toHaveLength(0);
    });

    it('tells the user when a stream fails to register', async () => {
      // Nothing retries a failed registration, so that stream is gone for the
      // window's lifetime — a `pty_output` that never registered is terminals
      // that never print another byte, and in a release WKWebView build the
      // console this used to go to does not exist.
      h.failListenFor = 'pty_output';
      await mountHook();
      expect(bannerTitles()).toEqual(['Lost backend updates: pty_output']);
    });

    it('drops a listener that resolves after unmount rather than leaking it', async () => {
      let release!: () => void;
      h.deferListen = new Promise<void>((resolve) => {
        release = resolve;
      });
      const { unmount } = renderHook(() => useTauriEvents());
      unmount();
      await act(async () => {
        release();
        await Promise.resolve();
      });
      // Each registration cleaned itself up the moment it resolved, so nothing
      // is left bound to a dead component.
      expect(Object.keys(h.listeners)).toHaveLength(0);
    });
  });

  describe('renderer liveness ping', () => {
    it('pings immediately on mount so a reloaded renderer checks in at once', async () => {
      await mountHook();
      expect(heartbeats()).toEqual(['renderer_heartbeat']);
    });

    it('keeps pinging on its own cadence', async () => {
      await mountHook();
      tick(9_000);
      // 3s cadence: the mount ping plus three interval ones.
      expect(heartbeats()).toHaveLength(4);
    });

    it('stops pinging once unmounted', async () => {
      const { unmount } = await mountHook();
      unmount();
      const before = h.invokeCalls.length;
      tick(30_000);
      expect(h.invokeCalls).toHaveLength(before);
    });
  });

  describe('stale-monitor banner', () => {
    it('stays silent through the boot window, before any beat has landed', async () => {
      await mountHook();
      // The fallback threshold applies to the app's own uptime too, so a slow
      // first beat must not make boot raise its own alarm.
      tick(INSIDE_THRESHOLD);
      expect(bannerTitles()).toEqual([]);
    });

    it('raises the banner once the app has been up and silent past the threshold', async () => {
      await mountHook();
      tick(PAST_THRESHOLD);
      expect(bannerTitles()).toEqual(['Session tracking paused']);
    });

    it('raises it exactly once per episode, not once per check', async () => {
      await mountHook();
      tick(PAST_THRESHOLD);
      tick(PAST_THRESHOLD * 2);
      expect(bannerTitles()).toEqual(['Session tracking paused']);
    });

    it('dismisses the banner the moment beats resume', async () => {
      await mountHook();
      tick(PAST_THRESHOLD);
      expect(bannerTitles()).toEqual(['Session tracking paused']);
      emit('monitor_heartbeat', healthyBeat);
      expect(bannerTitles()).toEqual([]);
    });

    it('re-raises after the banner is dismissed while the monitor is still dead', async () => {
      await mountHook();
      tick(PAST_THRESHOLD);
      const [pushed] = banners();
      // App auto-dismisses banners after 6s; the monitor is still silent.
      act(() => {
        useUiStore.getState().removeInAppNotification(pushed.id);
      });
      tick(2_000);
      expect(bannerTitles()).toEqual(['Session tracking paused']);
      // ...and the re-push is a *new* banner, not a resurrection of the old id.
      expect(banners()[0].id).toBeGreaterThan(pushed.id);
    });

    it('dismisses the exact banner it pushed, not whichever is last', async () => {
      await mountHook();
      tick(PAST_THRESHOLD);
      const stale = banners()[0];
      // An unrelated banner arrives between push and dismiss and shifts
      // positions — the reason the id is tracked rather than the index.
      emit('app_notification', {
        kind: 'waiting',
        title: 'Needs input',
        body: '',
        session_id: 7,
        pane_id: null,
      });
      emit('monitor_heartbeat', healthyBeat);
      expect(bannerTitles()).toEqual(['Needs input']);
      expect(banners().some((n) => n.id === stale.id)).toBe(false);
    });

    it('sizes the threshold from the cadence the beat reports', async () => {
      await mountHook();
      // Backgrounded app on the 10s idle cadence → 30s threshold. At 20s of
      // silence a fixed 10s threshold would already have false-positived.
      emit('monitor_heartbeat', { ...healthyBeat, cadence_ms: 10_000 });
      tick(20_000);
      expect(bannerTitles()).toEqual([]);
      tick(12_000);
      expect(bannerTitles()).toEqual(['Session tracking paused']);
    });

    it('shortens the threshold again when the cadence tightens', async () => {
      await mountHook();
      emit('monitor_heartbeat', { ...healthyBeat, cadence_ms: 10_000 });
      // Back to the 2s active cadence → 6s threshold.
      emit('monitor_heartbeat', healthyBeat);
      tick(8_000);
      expect(bannerTitles()).toEqual(['Session tracking paused']);
    });
  });

  describe('degraded-monitor banner', () => {
    const failingBeat = (errors: number, lastError: string | null = 'database is locked') => ({
      ts: 0,
      error_count: errors,
      last_error: lastError,
      cadence_ms: 2_000,
    });

    it('stays silent for a transient failure below the threshold', async () => {
      await mountHook();
      emit('monitor_heartbeat', failingBeat(4));
      expect(bannerTitles()).toEqual([]);
    });

    it('raises once failures are sustained, naming the actual error', async () => {
      await mountHook();
      emit('monitor_heartbeat', failingBeat(5));
      expect(bannerTitles()).toEqual(['Session tracking degraded']);
      expect(banners()[0].body).toContain('database is locked');
      expect(banners()[0].kind).toBe('error');
    });

    it('does not re-push every beat while the condition persists', async () => {
      await mountHook();
      for (let i = 5; i < 12; i++) emit('monitor_heartbeat', failingBeat(i));
      expect(bannerTitles()).toEqual(['Session tracking degraded']);
    });

    it('does not resurrect a banner the user deliberately dismissed', async () => {
      await mountHook();
      emit('monitor_heartbeat', failingBeat(5));
      act(() => {
        useUiStore.getState().removeInAppNotification(banners()[0].id);
      });
      // `kind: 'error'` never auto-dismisses, so re-pushing here would make the
      // banner impossible to get rid of while the monitor stays broken.
      emit('monitor_heartbeat', failingBeat(6));
      expect(bannerTitles()).toEqual([]);
    });

    it('clears the banner and re-arms when the monitor recovers', async () => {
      await mountHook();
      emit('monitor_heartbeat', failingBeat(5));
      // A successful tick resets the backend counter to 0.
      emit('monitor_heartbeat', healthyBeat);
      expect(bannerTitles()).toEqual([]);
      // Re-armed: a second episode raises a fresh banner.
      emit('monitor_heartbeat', failingBeat(5));
      expect(bannerTitles()).toEqual(['Session tracking degraded']);
    });

    it('is raised by beats that keep arriving, which no timing check can see', async () => {
      await mountHook();
      // Beat regularly, every one of them failing. Elapsed time never grows,
      // so the stale check stays silent — error_count is the only signal.
      for (let i = 0; i < 10; i++) {
        emit('monitor_heartbeat', failingBeat(i + 1));
        tick(2_000);
      }
      expect(bannerTitles()).toEqual(['Session tracking degraded']);
    });

    it('treats a beat from an older backend with no error_count as healthy', async () => {
      await mountHook();
      emit('monitor_heartbeat', { ts: 0 });
      expect(bannerTitles()).toEqual([]);
    });
  });

  describe('stopped-monitor banner', () => {
    const deadEvent = { restarts: 5, last_error: 'monitor tick panicked: index out of bounds' };

    it('raises a banner naming the failure and the restarts that were tried', async () => {
      await mountHook();
      emit('monitor_dead', deadEvent);
      expect(bannerTitles()).toEqual(['Session tracking stopped']);
      expect(banners()[0].body).toContain('5 restarts');
      expect(banners()[0].body).toContain('index out of bounds');
    });

    it('carries no action, because the only remedy it could offer cannot work', async () => {
      // `wake-monitor` notifies a Notify no task is waiting on. Against an
      // exited loop it provably cannot help.
      await mountHook();
      emit('monitor_dead', deadEvent);
      expect(banners()[0].action).toBeUndefined();
    });

    it('replaces a stale banner that was still offering Retry', async () => {
      await mountHook();
      tick(PAST_THRESHOLD);
      expect(banners()[0].action).toBe('wake-monitor');
      emit('monitor_dead', deadEvent);
      expect(bannerTitles()).toEqual(['Session tracking stopped']);
    });

    it('replaces a degraded banner, which describes a condition we have left', async () => {
      await mountHook();
      emit('monitor_heartbeat', {
        ts: 0,
        error_count: 5,
        last_error: 'database is locked',
        cadence_ms: 2_000,
      });
      expect(bannerTitles()).toEqual(['Session tracking degraded']);
      emit('monitor_dead', deadEvent);
      expect(bannerTitles()).toEqual(['Session tracking stopped']);
    });

    it('never offers Retry again, even on a later staleness episode', async () => {
      await mountHook();
      emit('monitor_dead', deadEvent);
      act(() => {
        useUiStore.getState().removeInAppNotification(banners()[0].id);
      });
      // The staleness poll keeps running; with no beats it will fire again.
      tick(PAST_THRESHOLD);
      expect(bannerTitles()).toEqual(['Session tracking stopped']);
      expect(banners()[0].action).toBeUndefined();
      expect(banners()[0].body).toContain('will not recover on its own');
    });

    it('survives a payload from a backend that sends no detail', async () => {
      await mountHook();
      emit('monitor_dead', {});
      expect(bannerTitles()).toEqual(['Session tracking stopped']);
      expect(banners()[0].body).toContain('could not be restarted');
    });
  });

  describe('event routing into the stores', () => {
    it('applies a status change to the session it names', async () => {
      useDomainStore.setState({ sessions: [session(1, 'active')] });
      await mountHook();
      emit('session_status_changed', { session_id: 1, status: 'waiting' });
      expect(useDomainStore.getState().sessions[0].status).toBe('waiting');
    });

    /**
     * Tags can be written by the app or, through the mailbox, by an MCP
     * client — one event so the row updates the same way either way.
     */
    it('applies tags written outside this window, and an explicit clear', async () => {
      useDomainStore.setState({ sessions: [session(1, 'active')] });
      await mountHook();
      emit('session_tags_updated', { session_id: 1, tags: ['auth-refactor', 'wip'] });
      expect(useDomainStore.getState().sessions[0].tags).toBe('auth-refactor,wip');
      emit('session_tags_updated', { session_id: 1, tags: [] });
      expect(useDomainStore.getState().sessions[0].tags).toBeNull();
    });

    /**
     * A prompt queued by an agent joins the queue a typed one joins, so the
     * cap, the delivery rule and the undo stay one mechanism.
     */
    it('puts a prompt queued from outside into the session queue', async () => {
      useDomainStore.setState({ sessions: [session(1, 'active')] });
      await mountHook();
      emit('prompt_queued', { session_id: 1, text: 'run the tests' });
      expect(useUiStore.getState().promptQueues[1]).toEqual(['run the tests']);
    });

    it('applies title and progress updates, including an explicit progress clear', async () => {
      useDomainStore.setState({ sessions: [session(1, 'active')] });
      await mountHook();
      emit('session_title_updated', { session_id: 1, title: 'Fix the parser' });
      emit('session_progress_updated', { session_id: 1, progress: 'Thinking…' });
      expect(useDomainStore.getState().sessions[0].title).toBe('Fix the parser');
      expect(useDomainStore.getState().progressBySession[1]).toBe('Thinking…');
      emit('session_progress_updated', { session_id: 1, progress: null });
      expect(useDomainStore.getState().progressBySession[1]).toBeUndefined();
    });

    it('records the active process of a supporting terminal', async () => {
      await mountHook();
      emit('terminal_active_process_updated', { terminal_id: 3, process: 'vim' });
      expect(useDomainStore.getState().terminalActiveProcesses[3]).toBe('vim');
    });

    it('writes PTY output to a mounted terminal', async () => {
      const written: Uint8Array[] = [];
      terminalRegistry.set(1, (data) => written.push(data));
      await mountHook();
      emit('pty_output', { session_id: 1, data: 'aGk=' });
      expect(new TextDecoder().decode(written[0])).toBe('hi');
    });

    it('buffers PTY output for a tab that is open but not mounted', async () => {
      useDomainStore.setState({ activeTabs: [99] });
      await mountHook();
      emit('pty_output', { session_id: 99, data: 'aGk=' });
      // LRU-evicted tabs have no registry entry; their output must survive to
      // be replayed on remount rather than being dropped.
      const chunks = drainPtyChunks(99);
      expect(chunks.map((c) => new TextDecoder().decode(c)).join('')).toBe('hi');
    });

    it('does not buffer PTY output for a tab this window never opened', async () => {
      // The backend broadcasts a tab no window has claimed yet, so every window
      // sees those chunks — and retaining them was up to 2 MB per tab of heap
      // this window will never drain.
      await mountHook();
      emit('pty_output', { session_id: 99, data: 'aGk=' });
      expect(drainPtyChunks(99)).toEqual([]);
    });
  });

  describe('per-window PTY routing', () => {
    it('declares the tabs this window holds on mount', async () => {
      useDomainStore.setState({ activeTabs: [1, -2] });
      await mountHook();
      // Matched on `tabIds` alone: the call also carries the window's byte
      // channel, which is an opaque object with no stable identity to assert.
      expect(subscriptionTabIds()).toContainEqual([1, -2]);
    });

    it('re-declares them the moment a tab opens, not a frame later', async () => {
      // An effect-driven sync would land after the render commit, and the first
      // bytes of a freshly spawned session arrive inside exactly that gap.
      await mountHook();
      const before = h.invokeArgs.length;
      act(() => {
        useDomainStore.getState().openTab(7);
      });
      expect(subscriptionTabIds(before)).toContainEqual([7]);
    });

    it('carries a fresh byte channel on every declaration', async () => {
      // After which every PTY chunk is delivered to a callback the renderer no longer has and
      // every pane in the window goes blank behind a live cursor.
      await mountHook();
      act(() => {
        useDomainStore.getState().openTab(7);
      });
      act(() => {
        useDomainStore.getState().openTab(8);
      });
      const sinks = subscriptionSinks();
      expect(sinks.length).toBeGreaterThan(1);
      expect(new Set(sinks).size).toBe(sinks.length);
    });

    it('logs a failed declaration rather than raising a banner for it', async () => {
      // This fires on every tab open, close and reorder, so whatever makes one
      // call fail makes the next several fail too — a banner apiece would evict
      // every other notification from the five-deep queue.
      h.failInvokeFor = new Set(['set_pty_subscriptions']);
      await mountHook();
      await act(async () => {});
      expect(bannerTitles()).toEqual([]);
      expect(h.invokeCalls).toContain('log_diagnostic');
    });

    it('stops declaring once unmounted', async () => {
      const { unmount } = await mountHook();
      unmount();
      const before = h.invokeArgs.length;
      act(() => {
        useDomainStore.getState().openTab(7);
      });
      expect(h.invokeArgs).toHaveLength(before);
    });
  });

  describe('desktop notification clicks', () => {
    it('opens the tab of a live session and selects it', async () => {
      useDomainStore.setState({ sessions: [session(5, 'waiting')] });
      await mountHook();
      emit('notification_clicked', { session_id: 5 });
      expect(useUiStore.getState().selection).toEqual({ kind: 'session', id: 5 });
      expect(useDomainStore.getState().activeTabs).toContain(5);
    });

    it('selects an ended session without opening a tab for it', async () => {
      useDomainStore.setState({ sessions: [session(6, 'ended')] });
      await mountHook();
      emit('notification_clicked', { session_id: 6 });
      expect(useUiStore.getState().selection).toEqual({ kind: 'session', id: 6 });
      expect(useDomainStore.getState().activeTabs).not.toContain(6);
    });

    it('dismisses the in-app banners for the same session', async () => {
      useDomainStore.setState({ sessions: [session(5, 'waiting')] });
      await mountHook();
      emit('app_notification', {
        kind: 'waiting',
        title: 'Session 5 needs input',
        body: '',
        session_id: 5,
        pane_id: null,
      });
      emit('app_notification', {
        kind: 'waiting',
        title: 'Session 9 needs input',
        body: '',
        session_id: 9,
        pane_id: null,
      });
      emit('notification_clicked', { session_id: 5 });
      // Only the clicked session's banner goes; the user hasn't answered the
      // other one.
      expect(bannerTitles()).toEqual(['Session 9 needs input']);
    });

    it('ignores a click for a session the store has never heard of', async () => {
      await mountHook();
      emit('notification_clicked', { session_id: 404 });
      expect(useUiStore.getState().selection).toEqual({ kind: 'none' });
      expect(useDomainStore.getState().activeTabs).toEqual([]);
    });
  });
});

/**
 * A registration whose removal is missing pins a disposed xterm — and its whole
 * scrollback buffer — live in a module-scope map for the rest of the launch,
 * and nothing observes it until WebContent memory does. Deriving the removal
 * from the registration is what makes the pair impossible to get wrong; these
 * are what keep it derived.
 */
describe('registerTerminal', () => {
  const TAB_ID = 42;

  // Every map `registerTerminal` writes. Listed once so the withdraw and
  // isolation assertions cover a newly added registry without being edited.
  const registries: Map<number, unknown>[] = [
    terminalRegistry,
    terminalSnapshotRegistry,
    terminalFocusRegistry,
    terminalBracketedPasteRegistry,
  ];

  beforeEach(() => {
    for (const registry of registries) registry.clear();
  });

  const handles = () => ({
    write: vi.fn(),
    snapshot: vi.fn(() => ['line']),
    focus: vi.fn(),
    bracketedPaste: vi.fn(() => true),
  });

  it('publishes every handle under the same tab id', () => {
    const hs = handles();

    registerTerminal(TAB_ID, hs);

    terminalRegistry.get(TAB_ID)!(new Uint8Array([1]));
    expect(hs.write).toHaveBeenCalledWith(new Uint8Array([1]));
    expect(terminalSnapshotRegistry.get(TAB_ID)!()).toEqual(['line']);
    terminalFocusRegistry.get(TAB_ID)!();
    expect(hs.focus).toHaveBeenCalled();
    expect(terminalBracketedPasteRegistry.get(TAB_ID)!()).toBe(true);
  });

  it('withdraws every one of them, leaving no map holding the terminal', () => {
    const unregister = registerTerminal(TAB_ID, handles());

    unregister();

    for (const registry of registries) expect(registry.has(TAB_ID)).toBe(false);
  });

  it('leaves another tab’s registration alone', () => {
    const unregister = registerTerminal(TAB_ID, handles());
    registerTerminal(-7, handles());

    unregister();

    for (const registry of registries) expect(registry.has(-7)).toBe(true);
  });
});
