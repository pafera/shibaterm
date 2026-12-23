import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { Session } from './types';

// Mutable fixtures the `invoke` mock reads, plus a log of every IPC call the
// app made. `vi.hoisted` is required because `vi.mock` factories are hoisted
// above normal module-scope consts.
const h = vi.hoisted(() => ({
  openTabSessions: [] as unknown[],
  activeSessions: [] as unknown[],
  supportingTerminals: [] as unknown[],
  failResumeSession: false,
  // Commands the mock should reject for, so a test can fail one specific IPC
  // call the way a real backend error would.
  failCommands: [] as string[],
  // Set to a pending promise to park `get_open_tab_sessions` mid-flight, which
  // is how a test opens the window where a second loadInitialState can start.
  deferOpenTabSessions: null as Promise<void> | null,
  calls: [] as Array<{ cmd: string; args: Record<string, unknown> | undefined }>,
  // Registered Tauri event handlers by event name, so tests can fire one.
  listeners: {} as Record<string, (event: unknown) => void>,
}));

// Mock ALL Tauri modules used by App.tsx and its transitive dependencies.
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
    h.calls.push({ cmd, args });
    if (h.failCommands.includes(cmd)) throw new Error(`${cmd} exploded`);
    switch (cmd) {
      case 'list_projects':
        return [];
      case 'list_session_activity':
        return {};
      case 'list_favorites':
        return [];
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
            scrollback_lines: 10000,
          },
          notifications: { enabled: false, quiet_hours_start: null, quiet_hours_end: null },
          sidebar: { width_percent: 20 },
        };
      case 'get_active_sessions':
        return h.activeSessions;
      // Sessions whose tab was open at shutdown, in saved tab_position order.
      // Returned regardless of status — see loadInitialState.
      case 'get_open_tab_sessions':
        if (h.deferOpenTabSessions) await h.deferOpenTabSessions;
        return h.openTabSessions;
      case 'list_all_supporting_terminals':
      case 'list_supporting_terminals':
        return h.supportingTerminals;
      case 'resume_session':
        if (h.failResumeSession) throw new Error('claude: No such file or directory (os error 2)');
        return { lost_conversation: false };
      case 'list_recent_projects':
        return [];
      case 'list_sessions':
        return [];
      case 'was_config_corrupted_on_startup':
        return false;
      case 'get_config_warnings':
        return [];
      default:
        return undefined;
    }
  }),
  // `Channel` is a class the real module exports; the hook constructs one for
  // the PTY byte stream. A stub with a settable `onmessage` is enough — no test
  // here drives bytes through it, and the ones that assert on PTY delivery use
  // the `pty_output` event path, which is the transport an unclaimed tab still
  // uses in production.
  Channel: class {
    onmessage: ((data: unknown) => void) | null = null;
  },
}));
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (event: string, handler: (e: unknown) => void) => {
    h.listeners[event] = handler;
    return () => {
      delete h.listeners[event];
    };
  }),
}));
vi.mock('@tauri-apps/api/path', () => ({
  homeDir: vi.fn().mockResolvedValue('/home/user'),
}));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: vi.fn(() => ({
    // `label` is load-bearing, not decoration: only the `main` window restores
    // the saved tabs, so a stand-in without it makes every restore test render
    // an empty app. See `lib/appWindow.ts`.
    label: 'main',
    setTitle: vi.fn().mockResolvedValue(undefined),
  })),
}));
vi.mock('@tauri-apps/plugin-notification', () => ({
  isPermissionGranted: vi.fn().mockResolvedValue(false),
  requestPermission: vi.fn().mockResolvedValue('granted'),
}));
vi.mock('@tauri-apps/plugin-clipboard-manager', () => ({
  readImage: vi.fn().mockResolvedValue(null),
  readText: vi.fn().mockResolvedValue(''),
  writeText: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({
  open: vi.fn().mockResolvedValue(null),
  save: vi.fn().mockResolvedValue(null),
}));
vi.mock('@tauri-apps/plugin-opener', () => ({
  openUrl: vi.fn().mockResolvedValue(undefined),
}));

// TerminalTab constructs a real xterm.js Terminal and a ResizeObserver, neither
// of which jsdom provides. These tests are about which tabs get restored, not
// about terminal rendering, so stub it to a marker element.
vi.mock('./components/TerminalTab', () => ({
  default: ({ tabId }: { tabId: number }) => <div data-testid={`terminal-${tabId}`} />,
}));

import App from './App';
import { useDomainStore } from './stores/domain';
import { useUiStore } from './stores/ui';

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

/** Session ids passed to `resume_session`, in call order. */
const resumedSessionIds = (): number[] =>
  h.calls.filter((c) => c.cmd === 'resume_session').map((c) => c.args?.sessionId as number);

/** Titles of the in-app error banners currently queued. */
const bannerTitles = (): string[] => useUiStore.getState().inAppNotifications.map((n) => n.title);

describe('App', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.openTabSessions = [];
    h.activeSessions = [];
    h.supportingTerminals = [];
    h.failResumeSession = false;
    h.failCommands = [];
    h.deferOpenTabSessions = null;
    h.calls = [];
    h.listeners = {};
    // Both stores are module singletons that persist across tests in this file.
    useDomainStore.setState({
      projects: [],
      sessions: [],
      supportingTerminals: [],
      activeTabs: [],
      favoriteProjectIds: [],
      terminalActiveProcesses: {},
      progressBySession: {},
      activityBySession: {},
      stateEnteredAt: {},
    });
    useUiStore.setState({
      activeTabId: null,
      lastActiveTabByProject: {},
      selection: { kind: 'none' },
      inAppNotifications: [],
      missionControlActive: false,
      overviewActive: false,
      pendingRestoreResume: [],
      restoreResumeFailures: {},
    });
  });

  it('renders without crashing', () => {
    render(<App />);
    // DetailPanel renders a Welcome region when selection.kind === 'none'
    expect(screen.getByRole('region', { name: 'Welcome' })).toBeInTheDocument();
  });

  describe('dormant tab restore', () => {
    it('restores tabs for sessions that are no longer live', async () => {
      // The realistic restart shape: startup crash-recovery has already marked
      // every previously-open session crashed, so nothing is live.
      h.openTabSessions = [session(1, 'crashed'), session(2, 'crashed')];

      render(<App />);

      // Wait for the whole restored UI in one place: the tab count alone is not
      // a sufficient signal, since the terminal panes are a further derived
      // render of the same restore. Asserting them separately assumed they were
      // mounted the instant the tab count settled.
      await waitFor(() => {
        expect(useDomainStore.getState().activeTabs).toEqual([1, 2]);
        expect(screen.getAllByRole('tab')).toHaveLength(2);
        // A missing `scrollback_lines` in this fixture used to make the mount
        // cap NaN, mounting zero terminal panes regardless of open tab count.
        expect(screen.getByTestId('terminal-1')).toBeInTheDocument();
        expect(screen.getByTestId('terminal-2')).toBeInTheDocument();
      });
    });

    it('holds the dormant tabs open via pendingRestoreResume', async () => {
      h.openTabSessions = [session(1, 'crashed'), session(2, 'ended')];

      render(<App />);

      // Session 1 is the focus target and resumes immediately, so only the
      // unfocused session 2 is still being held open by the pending set.
      await waitFor(() => {
        expect(useUiStore.getState().pendingRestoreResume).toEqual([2]);
      });
    });

    it('resumes only the focused tab, leaving the rest dormant', async () => {
      h.openTabSessions = [session(1, 'crashed'), session(2, 'crashed'), session(3, 'crashed')];

      render(<App />);

      await waitFor(() => expect(resumedSessionIds()).toEqual([1]));
      expect(useUiStore.getState().activeTabId).toBe(1);
      // Sessions 2 and 3 stay dormant — no process spawned for them.
      expect(useDomainStore.getState().activeTabs).toEqual([1, 2, 3]);
    });

    it('marks a resumed AI session waiting so its tab survives on liveness alone', async () => {
      h.openTabSessions = [session(1, 'crashed')];

      render(<App />);

      await waitFor(() => {
        expect(useDomainStore.getState().sessions.find((s) => s.id === 1)?.status).toBe('waiting');
      });
      expect(useUiStore.getState().pendingRestoreResume).toEqual([]);
      expect(screen.getAllByRole('tab')).toHaveLength(1);
    });

    it('keeps a dormant tab visible when its lazy resume fails', async () => {
      h.openTabSessions = [session(1, 'crashed')];
      h.failResumeSession = true;

      render(<App />);

      await waitFor(() => expect(resumedSessionIds()).toEqual([1]));
      // The id must stay in the pending set: it is the only thing keeping the
      // tab on screen, so clearing it would make the tab vanish on failure.
      expect(useUiStore.getState().pendingRestoreResume).toEqual([1]);
      expect(screen.getAllByRole('tab')).toHaveLength(1);
      // The reason is recorded against the session so the pane can render it
      // with a Retry (see TerminalTab.test.tsx) rather than a transient banner.
      expect(useUiStore.getState().restoreResumeFailures[1]).toMatch(/not found/);
    });

    it('does not re-attempt a failed resume when the tab is refocused', async () => {
      h.openTabSessions = [session(1, 'crashed'), session(2, 'crashed')];
      h.failResumeSession = true;

      render(<App />);
      await waitFor(() => expect(useUiStore.getState().restoreResumeFailures[1]).toBeDefined());

      // Focus away and back. Without the failure guard this re-fires on every
      // return, turning a missing binary into a spawn-fail loop driven by
      // ordinary tab switching.
      await act(async () => {
        useUiStore.getState().setActiveTab(2);
      });
      await act(async () => {
        useUiStore.getState().setActiveTab(1);
      });

      expect(resumedSessionIds().filter((id) => id === 1)).toEqual([1]);
    });

    it('restores a live session eagerly without a lazy resume', async () => {
      h.openTabSessions = [session(1, 'active')];

      render(<App />);

      await waitFor(() => expect(screen.getAllByRole('tab')).toHaveLength(1));
      expect(resumedSessionIds()).toEqual([]);
      expect(useUiStore.getState().pendingRestoreResume).toEqual([]);
    });

    it('prefers a live session over a dormant one for the startup focus', async () => {
      h.openTabSessions = [session(1, 'crashed'), session(2, 'active')];

      render(<App />);

      await waitFor(() => expect(useUiStore.getState().activeTabId).toBe(2));
      // Nothing was resumed: the live session needed none, and the dormant one
      // was never focused.
      expect(resumedSessionIds()).toEqual([]);
      expect(useUiStore.getState().pendingRestoreResume).toEqual([1]);
    });
  });

  // `loadInitialState` used to run unguarded, so any rejected IPC call aborted
  // it mid-function: no banner, no restored tabs, and — because the tab-order
  // persistence gate was the very last statement — layout persistence dead for
  // the rest of the session, with the only trace an unhandled rejection in a
  // console that does not exist in a release WKWebView build.
  describe('startup failure handling', () => {
    it('surfaces a banner but still restores tabs when the config load fails', async () => {
      h.failCommands = ['get_config'];
      h.openTabSessions = [session(1, 'crashed')];

      render(<App />);

      await waitFor(() => expect(bannerTitles()).toContain('Failed to load settings'));
      // Settings and restore are guarded separately for exactly this: an
      // unreadable config costs the user their theme, not their tabs.
      await waitFor(() => expect(useDomainStore.getState().activeTabs).toEqual([1]));
    });

    it('surfaces a banner when the session scan fails', async () => {
      h.failCommands = ['get_open_tab_sessions'];

      render(<App />);

      await waitFor(() => expect(bannerTitles()).toContain('Failed to restore your session tabs'));
      expect(useDomainStore.getState().activeTabs).toEqual([]);
    });

    it('keeps persisting tab order after a failed restore', async () => {
      h.failCommands = ['get_open_tab_sessions'];

      render(<App />);
      await waitFor(() => expect(bannerTitles()).toContain('Failed to restore your session tabs'));

      // Nothing was restored, so nothing may be written yet: `save_tab_order`
      // NULLs every stored position before writing, so persisting the empty
      // set here would erase the layout the restore just failed to load.
      expect(h.calls.filter((c) => c.cmd === 'save_tab_order')).toEqual([]);

      // The user opens a tab by hand. Before the fix the gate was still shut,
      // so this — and every layout change for the rest of the session — was
      // silently never saved.
      await act(async () => {
        useDomainStore.getState().openTab(7);
      });

      await waitFor(
        () =>
          expect(h.calls.find((c) => c.cmd === 'save_tab_order')?.args?.positions).toEqual([
            [7, 0],
          ]),
        { timeout: 2000 },
      );
    });

    it('still restores tabs when a discovery refresh supersedes the initial scan', async () => {
      h.openTabSessions = [session(1, 'crashed')];
      let release!: () => void;
      h.deferOpenTabSessions = new Promise<void>((resolve) => {
        release = resolve;
      });

      render(<App />);

      // Park the mount call inside its session scan, then let the background
      // discovery scan's refresh start and bump the load generation.
      await waitFor(() => expect(h.listeners['recent_projects_updated']).toBeDefined());
      await waitFor(() =>
        expect(h.calls.some((c) => c.cmd === 'get_open_tab_sessions')).toBe(true),
      );
      h.deferOpenTabSessions = null;
      await act(async () => {
        h.listeners['recent_projects_updated']({});
      });
      await act(async () => {
        release();
      });

      // The refresh supersedes the mount call's store seeding but must
      // not supersede its tab restore: refreshes pass restoreTabs=false, so
      // nothing else will ever perform it.
      await waitFor(() => expect(useDomainStore.getState().activeTabs).toEqual([1]));
      await waitFor(() => expect(screen.getAllByRole('tab')).toHaveLength(1));
    });
  });
});
