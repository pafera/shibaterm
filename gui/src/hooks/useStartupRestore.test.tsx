import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { Session, SupportingTerminal } from '../types';

const h = vi.hoisted(() => ({
  projects: [] as unknown[],
  favorites: [] as number[],
  activeSessions: [] as unknown[],
  openTabSessions: [] as unknown[],
  terminals: [] as unknown[],
  sidebar: { width_percent: 20 },
  shortcuts: {} as Record<string, string> | undefined,
  /** Commands the mock rejects, so a test can fail one IPC call in isolation. */
  failCommands: [] as string[],
  /** Park `get_open_tab_sessions` mid-flight to open a supersession window. */
  deferOpenTabSessions: null as Promise<void> | null,
  /** Observe a command the moment it is entered, before it awaits anything. */
  onCall: null as ((cmd: string, args?: Record<string, unknown>) => void) | null,
  /** Observe a command as it resolves. Pairs with `onCall` to count overlap. */
  settleCall: null as ((cmd: string, args?: Record<string, unknown>) => void) | null,
  /**
   * Microtask ticks a command waits before resolving, so a test can make one
   * call finish after a later one and check that ordering survives it.
   */
  slowCommands: {} as Record<string, (args?: Record<string, unknown>) => number>,
  calls: [] as Array<{ cmd: string; args?: Record<string, unknown> }>,
  listeners: {} as Record<string, () => void>,
  /** Which window this renderer is in; secondary windows skip tab restore. */
  isMainWindow: true,
  /** The session a secondary window was opened for, from the URL. */
  requestedSessionId: null as number | null,
  /** The `[notifications]` block `get_config` returns. */
  notifications: { enabled: false, quiet_hours_start: null, quiet_hours_end: null } as {
    enabled: boolean;
    quiet_hours_start: number | null;
    quiet_hours_end: number | null;
  },
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
    h.calls.push({ cmd, args });
    h.onCall?.(cmd, args);
    if (h.failCommands.includes(cmd)) throw new Error(`${cmd} exploded`);
    for (let tick = h.slowCommands[cmd]?.(args) ?? 0; tick > 0; tick--) {
      await Promise.resolve();
    }
    h.settleCall?.(cmd, args);
    switch (cmd) {
      case 'list_projects':
        return h.projects;
      case 'list_favorites':
        return h.favorites;
      case 'get_config':
        return {
          appearance: {
            ui_theme: 'Navy',
            ui_font_size: 13,
            font_family: 'inherit',
            ui_colors: {},
            dismissed_hints: [],
            copy_on_select: true,
            normalize_on_copy: false,
            terminal_theme: null,
            show_sidebar: true,
          },
          notifications: h.notifications,
          sidebar: h.sidebar,
          shortcuts: h.shortcuts,
        };
      case 'get_active_sessions':
        return h.activeSessions;
      case 'get_open_tab_sessions': {
        // Snapshot before parking and consume the gate, so only the *first*
        // scan waits and it resolves with the rows it would really have read.
        // Both matter: the supersession tests need one scan held open while a
        // second runs to completion with fresher data.
        const rows = h.openTabSessions;
        const gate = h.deferOpenTabSessions;
        if (gate) {
          h.deferOpenTabSessions = null;
          await gate;
        }
        return rows;
      }
      case 'list_all_supporting_terminals':
        return h.terminals;
      default:
        return undefined;
    }
  }),
}));
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (event: string, handler: () => void) => {
    h.listeners[event] = handler;
    return () => {
      delete h.listeners[event];
    };
  }),
}));
vi.mock('@tauri-apps/plugin-notification', () => ({
  isPermissionGranted: vi.fn().mockResolvedValue(false),
  requestPermission: vi.fn().mockResolvedValue('granted'),
}));
vi.mock('../lib/appWindow', () => ({
  MAIN_WINDOW_LABEL: 'main',
  currentWindowLabel: () => (h.isMainWindow ? 'main' : 'satellite'),
  isMainWindow: () => h.isMainWindow,
  requestedSessionId: () => h.requestedSessionId,
}));

import { useStartupRestore } from './useStartupRestore';
import { markPtyOutputBound } from '../lib/ptyOutputGate';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';

const session = (
  id: number,
  status: Session['status'],
  overrides: Partial<Session> = {},
): Session => ({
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
  ...overrides,
});

const terminal = (id: number, sessionId: number): SupportingTerminal => ({
  id,
  session_id: sessionId,
  pty_key: `pty-shell-${id}`,
  label: `shell ${id}`,
  created_at: '2026-01-01T00:00:00Z',
});

const options = () => ({
  applySidebarConfig: vi.fn(),
  onRestoreSettled: vi.fn(),
});

const callsTo = (cmd: string) => h.calls.filter((c) => c.cmd === cmd);
const bannerTitles = () => useUiStore.getState().inAppNotifications.map((n) => n.title);
const storeSessionIds = () =>
  useDomainStore
    .getState()
    .sessions.map((s) => s.id)
    .sort((a, b) => a - b);

/** Mount the hook and wait for the mount-time restore to settle. */
async function mountRestore(opts = options()) {
  const rendered = renderHook(() => useStartupRestore(opts));
  await waitFor(() => expect(opts.onRestoreSettled).toHaveBeenCalled());
  return { ...rendered, opts };
}

describe('useStartupRestore', () => {
  beforeEach(() => {
    // Nothing spawns until the `pty_output` listener is bound, and this file
    // renders the restore without the hook that binds it. Opening the gate is
    // what stands in for `useTauriEvents`; the test below covers the gate
    // itself, on a module instance of its own.
    markPtyOutputBound();
    vi.clearAllMocks();
    h.projects = [];
    h.favorites = [];
    h.activeSessions = [];
    h.openTabSessions = [];
    h.terminals = [];
    h.sidebar = { width_percent: 20 };
    h.shortcuts = {};
    h.failCommands = [];
    h.deferOpenTabSessions = null;
    h.onCall = null;
    h.settleCall = null;
    h.slowCommands = {};
    h.calls = [];
    h.listeners = {};
    h.isMainWindow = true;
    h.requestedSessionId = null;
    h.notifications = { enabled: false, quiet_hours_start: null, quiet_hours_end: null };
    useDomainStore.setState({
      projects: [],
      sessions: [],
      supportingTerminals: [],
      activeTabs: [],
      favoriteProjectIds: [],
      terminalActiveProcesses: {},
      progressBySession: {},
      stateEnteredAt: {},
    });
    useUiStore.setState({
      activeTabId: null,
      selection: { kind: 'none' },
      inAppNotifications: [],
      pendingRestoreResume: [],
      restoreResumeFailures: {},
    });
  });

  describe('store seeding', () => {
    it('seeds the union of live sessions and open-tab sessions', async () => {
      // Startup crash-recovery already ended every previously-live session, so
      // get_active_sessions omits them. A tab whose session is missing from the
      // store gets filtered straight back out by computeVisibleTabs, however
      // faithfully the tab itself was restored.
      h.activeSessions = [session(1, 'active')];
      h.openTabSessions = [session(2, 'crashed'), session(3, 'ended')];
      await mountRestore();
      expect(storeSessionIds()).toEqual([1, 2, 3]);
    });

    it('lets the live scan win where the two overlap', async () => {
      h.openTabSessions = [session(1, 'crashed')];
      h.activeSessions = [session(1, 'active')];
      await mountRestore();
      expect(useDomainStore.getState().sessions[0].status).toBe('active');
    });

    it('loads projects and favorites', async () => {
      h.projects = [{ id: 10, path: '/repos/x', name: 'x', color: null, last_opened_at: null }];
      h.favorites = [10];
      await mountRestore();
      await waitFor(() => expect(useDomainStore.getState().favoriteProjectIds).toEqual([10]));
      expect(useDomainStore.getState().projects).toHaveLength(1);
    });

    it('adopts the persisted sidebar block', async () => {
      h.sidebar = { width_percent: 33 };
      const { opts } = await mountRestore();
      expect(opts.applySidebarConfig).toHaveBeenCalledWith(h.sidebar);
    });

    it('tolerates a config written before the [shortcuts] section existed', async () => {
      h.shortcuts = undefined;
      await mountRestore();
      expect(useDomainStore.getState().shortcuts).toEqual({});
    });
  });

  describe('the two halves are guarded separately', () => {
    it('still restores tabs when the settings load fails', async () => {
      // They share no data. Collapsing them under one `try` would make an
      // unreadable config.toml cost the user every restored tab as well.
      h.failCommands = ['get_config'];
      h.openTabSessions = [session(1, 'crashed'), session(2, 'crashed')];
      await mountRestore();
      expect(useDomainStore.getState().activeTabs).toEqual([1, 2]);
      expect(bannerTitles()).toEqual(['Failed to load settings']);
    });

    it('still applies settings when the session scan fails', async () => {
      h.failCommands = ['get_active_sessions'];
      h.sidebar = { width_percent: 33 };
      const { opts } = await mountRestore();
      expect(opts.applySidebarConfig).toHaveBeenCalledWith(h.sidebar);
      expect(bannerTitles()).toEqual(['Failed to restore your session tabs']);
    });

    it('opens the tab-order gate on the failure path too', async () => {
      // onRestoreSettled runs in a `finally`; a restore that threw must not
      // leave tab-order persistence permanently closed.
      h.failCommands = ['get_open_tab_sessions'];
      const { opts } = await mountRestore();
      expect(opts.onRestoreSettled).toHaveBeenCalledTimes(1);
    });
  });

  describe('tab restore', () => {
    it('restores tabs regardless of status, in saved order', async () => {
      h.openTabSessions = [session(3, 'ended'), session(1, 'crashed'), session(2, 'ended')];
      await mountRestore();
      expect(useDomainStore.getState().activeTabs).toEqual([3, 1, 2]);
    });

    it('marks non-live restored sessions as pending a lazy resume', async () => {
      h.openTabSessions = [session(1, 'active'), session(2, 'crashed')];
      h.activeSessions = [session(1, 'active')];
      await mountRestore();
      expect(useUiStore.getState().pendingRestoreResume).toEqual([2]);
    });

    it('spawns supporting terminals only for the live sessions', async () => {
      h.openTabSessions = [session(1, 'active'), session(2, 'crashed')];
      h.activeSessions = [session(1, 'active')];
      h.terminals = [terminal(7, 1), terminal(8, 2)];
      await mountRestore();
      // Spawning a dormant session's shells is exactly what the dormant
      // restore exists to avoid.
      expect(callsTo('resume_supporting_terminal').map((c) => c.args?.terminalId)).toEqual([7]);
    });

    it('asks for no process until the pty_output listener is bound', async () => {
      // A resumed tool prints immediately, and bytes emitted before
      // `pty_output` is bound are dropped. The replay handoff repaints the
      // screen, so the only visible loss is scrollback — which is where the
      // tool's first lines live. Fresh modules so this sees the gate shut:
      // every other test in this file opens it in `beforeEach`.
      vi.resetModules();
      const [restore, gate] = await Promise.all([
        import('./useStartupRestore'),
        import('../lib/ptyOutputGate'),
      ]);
      h.openTabSessions = [session(1, 'active')];
      h.activeSessions = [session(1, 'active')];
      h.terminals = [terminal(7, 1)];

      const opts = options();
      renderHook(() => restore.useStartupRestore(opts));
      await waitFor(() => expect(callsTo('list_all_supporting_terminals')).toHaveLength(1));
      await act(async () => {
        await Promise.resolve();
      });
      expect(callsTo('resume_supporting_terminal')).toHaveLength(0);

      gate.markPtyOutputBound();
      await waitFor(() => expect(opts.onRestoreSettled).toHaveBeenCalled());
      expect(callsTo('resume_supporting_terminal').map((c) => c.args?.terminalId)).toEqual([7]);
    });

    it('restores live sessions that have no saved tab position', async () => {
      // Sessions created moments before a crash, before the debounced persist
      // could fire, and the first launch after the tab_position migration.
      h.openTabSessions = [session(1, 'crashed')];
      h.activeSessions = [session(9, 'active')];
      await mountRestore();
      expect(useDomainStore.getState().activeTabs).toEqual([1, 9]);
    });

    it('does not duplicate a live session that also has a saved position', async () => {
      h.openTabSessions = [session(1, 'active')];
      h.activeSessions = [session(1, 'active')];
      await mountRestore();
      expect(useDomainStore.getState().activeTabs).toEqual([1]);
    });

    it('lands startup focus on the first live session, not merely the first tab', async () => {
      h.openTabSessions = [session(1, 'crashed'), session(2, 'active'), session(3, 'ended')];
      h.activeSessions = [session(2, 'active')];
      await mountRestore();
      // openTab leaves focus on the last tab opened; the re-home must prefer a
      // running session so the startup focus doesn't spend its lazy resume on
      // a dormant one.
      expect(useUiStore.getState().activeTabId).toBe(2);
    });

    it('falls back to the first tab when nothing restored is live', async () => {
      h.openTabSessions = [session(4, 'crashed'), session(5, 'ended')];
      await mountRestore();
      expect(useUiStore.getState().activeTabId).toBe(4);
    });

    it('opens every session tab before any process is asked for', async () => {
      // The layout is store writes; the spawns are IPC. Interleaving them made
      // the strip fill in one tab per round trip on a cold boot.
      const tabsWhenFirstSpawnRan: number[][] = [];
      h.onCall = (cmd) => {
        if (cmd === 'resume_supporting_terminal') {
          tabsWhenFirstSpawnRan.push([...useDomainStore.getState().activeTabs]);
        }
      };
      h.openTabSessions = [session(1, 'active'), session(2, 'active'), session(3, 'active')];
      h.activeSessions = h.openTabSessions;
      h.terminals = [terminal(7, 3)];
      await mountRestore();
      expect(tabsWhenFirstSpawnRan[0]).toEqual([1, 2, 3]);
    });

    it('overlaps the spawns of the sessions behind the focused one', async () => {
      // Serialising these was the dominant contributor to time-to-usable: each
      // restored session waited on the previous one's IPC round trip *and*
      // process spawn.
      let inFlight = 0;
      let peak = 0;
      h.onCall = (cmd) => {
        if (cmd !== 'resume_supporting_terminal') return;
        inFlight += 1;
        peak = Math.max(peak, inFlight);
      };
      h.settleCall = (cmd) => {
        if (cmd === 'resume_supporting_terminal') inFlight -= 1;
      };
      // Keep each spawn pending for a tick, so overlap is observable at all.
      h.slowCommands = { resume_supporting_terminal: () => 2 };
      h.openTabSessions = [1, 2, 3, 4, 5].map((id) => session(id, 'active'));
      h.activeSessions = h.openTabSessions;
      h.terminals = [1, 2, 3, 4, 5].map((id) => terminal(id + 10, id));
      await mountRestore();
      expect(peak).toBeGreaterThan(1);
    });

    it('keeps shell tabs in saved session order despite overlapping spawns', async () => {
      // Committing each spawn as it finished would interleave one session's
      // shells into another's and reshuffle the strip on every launch.
      h.slowCommands = { resume_supporting_terminal: (args) => (args?.sessionId === 2 ? 3 : 0) };
      h.openTabSessions = [session(1, 'active'), session(2, 'active'), session(3, 'active')];
      h.activeSessions = h.openTabSessions;
      h.terminals = [terminal(71, 1), terminal(72, 2), terminal(73, 3)];
      await mountRestore();
      expect(useDomainStore.getState().activeTabs).toEqual([1, 2, 3, -71, -72, -73]);
    });
  });

  describe('reload()', () => {
    it('re-seeds the store without restoring tabs', async () => {
      const { result, opts } = await mountRestore();
      h.activeSessions = [session(42, 'active')];
      h.openTabSessions = [session(43, 'ended')];

      await act(async () => {
        await result.current.reload(false);
      });

      expect(storeSessionIds()).toEqual([42, 43]);
      // Re-running the restore after a replace-mode import would try to spawn
      // shells for sessions whose PTYs were just torn down.
      expect(useDomainStore.getState().activeTabs).toEqual([]);
      expect(opts.onRestoreSettled).toHaveBeenCalledTimes(1);
    });

    it('re-runs after the background discovery scan finishes', async () => {
      await mountRestore();
      const before = callsTo('get_active_sessions').length;
      h.activeSessions = [session(77, 'active')];

      await act(async () => {
        h.listeners['recent_projects_updated']?.();
        await Promise.resolve();
      });

      await waitFor(() => expect(storeSessionIds()).toEqual([77]));
      expect(callsTo('get_active_sessions').length).toBeGreaterThan(before);
      expect(useDomainStore.getState().activeTabs).toEqual([]);
    });
  });

  describe('the generation guard', () => {
    /**
     * Park the mount scan inside its session read, then run a second scan to
     * completion with fresher data. Returns once the mount scan is genuinely
     * in flight — waiting for the call to land rather than assuming a
     * microtask count, since the settings half awaits several promises first.
     */
    async function withMountScanParked(opts: ReturnType<typeof options>) {
      let release!: () => void;
      h.deferOpenTabSessions = new Promise<void>((resolve) => {
        release = resolve;
      });
      const rendered = renderHook(() => useStartupRestore(opts));
      await waitFor(() => expect(callsTo('get_open_tab_sessions')).toHaveLength(1));
      return { ...rendered, release };
    }

    it('drops a superseded scan rather than stomping fresher state', async () => {
      h.activeSessions = [session(1, 'active')];
      h.openTabSessions = [session(1, 'active')];
      const opts = options();
      const { result, release } = await withMountScanParked(opts);

      // A discovery refresh starts and finishes with fresher data while the
      // mount scan is still waiting on its own read.
      h.activeSessions = [session(2, 'active')];
      h.openTabSessions = [];
      await act(async () => {
        await result.current.reload(false);
      });
      expect(storeSessionIds()).toEqual([2]);

      await act(async () => {
        release();
        await Promise.resolve();
      });
      await waitFor(() => expect(opts.onRestoreSettled).toHaveBeenCalled());

      // The stale scan bailed out of seeding rather than reinstating session 1.
      expect(storeSessionIds()).toEqual([2]);
    });

    it('still restores tabs when its own scan was superseded', async () => {
      // Scoping the guard to seeding only is load-bearing: bailing outright
      // would silently skip the entire restore, and the discovery scan's
      // recent_projects_updated fires a second or two after startup — while
      // the settings half can still be parked on a permission dialog.
      h.openTabSessions = [session(1, 'crashed'), session(2, 'crashed')];
      const opts = options();
      const { result, release } = await withMountScanParked(opts);

      h.openTabSessions = [];
      await act(async () => {
        await result.current.reload(false);
      });
      expect(useDomainStore.getState().activeTabs).toEqual([]);

      await act(async () => {
        release();
        await Promise.resolve();
      });
      await waitFor(() => expect(opts.onRestoreSettled).toHaveBeenCalled());

      expect(useDomainStore.getState().activeTabs).toEqual([1, 2]);
    });
  });

  describe('the notification permission prompt', () => {
    it('requests the OS permission when notifications are on and it is still undecided', async () => {
      // `readNotificationPermission` reads the plugin grant and falls back to
      // the browser's, which is "default" until the user is asked. With
      // notifications on, that undecided state is the one that must trigger the
      // prompt — never asking leaves the feature silently off.
      h.notifications = { enabled: true, quiet_hours_start: null, quiet_hours_end: null };
      await mountRestore();
      await waitFor(() => expect(useDomainStore.getState().notificationPermission).toBe('granted'));
    });
  });

  describe('secondary windows', () => {
    it('opens the session the window was requested for', async () => {
      // A satellite window opens empty — except when it was opened *for* a
      // session, which the URL names. That requested id is the only tab that
      // must resolve; every other saved tab is deliberately not restored.
      h.isMainWindow = false;
      h.requestedSessionId = 5;
      h.openTabSessions = [session(5, 'crashed')];
      await mountRestore();
      expect(useUiStore.getState().activeTabId).toBe(5);
      expect(useDomainStore.getState().activeTabs).toEqual([5]);
      expect(useUiStore.getState().pendingRestoreResume).toEqual([5]);
    });
  });
});
