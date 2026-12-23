import { describe, it, expect, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { buildPaletteItems, PaletteCallbacks, PaletteSnapshot } from './buildPaletteItems';
import {
  AppearanceConfig,
  DEFAULT_APPEARANCE,
  DEFAULT_NOTIFICATIONS,
  NotificationsConfig,
  Project,
  Session,
  SupportingTerminal,
  TranscriptSearchHit,
} from '../../types';

// Stub @tauri-apps/api/core's invoke so the toggles don't actually try to call
// the backend. Each test resets the calls collector if it cares about IPC.
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async () => undefined),
}));
vi.mock('../../lib/notifications', () => ({
  requestNotificationPermission: vi.fn(async () => 'granted'),
}));

function project(overrides: Partial<Project>): Project {
  return {
    id: 1,
    name: 'demo',
    path: '/Users/alice/code/demo',
    bg_color: null,
    terminal_theme: null,
    discovered: false,
    auto_accept: false,
    transcripts_enabled: null,
    notifications_mode: null,
    created_at: null,
    updated_at: null,
    workspace: null,
    archived: false,
    ...overrides,
  };
}

function session(overrides: Partial<Session>): Session {
  return {
    id: 100,
    project_id: 1,
    tool: 'claude',
    pane_id: null,
    pid: null,
    cwd: '/Users/alice/code/demo',
    bg_color: null,
    started_at: '2026-01-01T00:00:00Z',
    ended_at: null,
    status: 'active',
    external_id: null,
    title: null,
    exit_code: null,
    tab_position: null,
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
  };
}

function defaultSnap(): PaletteSnapshot {
  return {
    projects: [],
    sessions: [],
    supportingTerminals: [],
    activeTabs: [],
    activeTabId: null,
    selection: { kind: 'none' },
    favoriteProjectIds: [],
    appearance: DEFAULT_APPEARANCE,
    notifications: DEFAULT_NOTIFICATIONS,
    recentProjects: [],
    forkableSessionId: null,
    transcriptHits: [],
    conversationHits: [],
    transcriptQuery: '',
    missionControlActive: false,
    attentionInboxActive: false,
    overviewActive: false,
    digestActive: false,
    paneCount: 1,
    zoomedTabId: null,
    activeSessionId: null,
    shortcuts: {},
  };
}

function defaultCb(): PaletteCallbacks {
  return {
    setActiveTab: vi.fn(),
    setSelection: vi.fn(),
    openTab: vi.fn(),
    upsertSession: vi.fn(),
    setSupportingTerminals: vi.fn(),
    setAppearance: vi.fn(),
    setNotifications: vi.fn(),
    addFavoriteId: vi.fn(),
    removeFavoriteId: vi.fn(),
    reopenClosedTab: vi.fn(),
    spawnShell: vi.fn(async () => 1),
    closeTab: vi.fn(async () => undefined),
    onOpenSettings: vi.fn(),
    onNewSession: vi.fn(),
    onFanOut: vi.fn(),
    toggleMissionControl: vi.fn(),
    toggleAttentionInbox: vi.fn(),
    toggleDigest: vi.fn(),
    toggleOverview: vi.fn(),
    onShowTutorial: vi.fn(),
    onStartTour: vi.fn(),
    onSearchHistory: vi.fn(),
    onSearchFailedThisWeek: vi.fn(),
    openTerminalSearch: vi.fn(),
    openTranscriptViewer: vi.fn(),
    splitPane: vi.fn(),
    unsplitPanes: vi.fn(),
    toggleZoomPane: vi.fn(),
    onOpenPromptTemplates: vi.fn(),
    onOpenBroadcast: vi.fn(),
    onFork: vi.fn(),
  };
}

describe('buildPaletteItems — open tabs', () => {
  it('emits one tab item per activeTab entry', () => {
    const snap: PaletteSnapshot = {
      ...defaultSnap(),
      projects: [project({})],
      sessions: [session({})],
      activeTabs: [100],
      activeTabId: 100,
    };
    const items = buildPaletteItems(snap, defaultCb());
    const tabs = items.filter((i) => i.group === 'tab');
    expect(tabs).toHaveLength(1);
    expect(tabs[0].id).toBe('tab:100');
    expect(tabs[0].label).toContain('demo');
  });

  it('setActiveTab is invoked when a tab item runs', async () => {
    const cb = defaultCb();
    const snap: PaletteSnapshot = {
      ...defaultSnap(),
      projects: [project({})],
      sessions: [session({})],
      activeTabs: [100],
      activeTabId: 100,
    };
    const items = buildPaletteItems(snap, cb);
    await items.find((i) => i.group === 'tab')!.run();
    expect(cb.setActiveTab).toHaveBeenCalledWith(100);
  });
});

describe('buildPaletteItems — resume vs open tabs', () => {
  it("a live session that's already a tab does not appear in resume group", () => {
    const snap: PaletteSnapshot = {
      ...defaultSnap(),
      projects: [project({})],
      sessions: [session({})],
      activeTabs: [100],
    };
    const items = buildPaletteItems(snap, defaultCb());
    expect(items.find((i) => i.group === 'session')).toBeUndefined();
  });

  it('a live session NOT in activeTabs appears in resume group', () => {
    const snap: PaletteSnapshot = {
      ...defaultSnap(),
      projects: [project({})],
      sessions: [session({})],
      activeTabs: [],
    };
    const items = buildPaletteItems(snap, defaultCb());
    const resume = items.filter((i) => i.group === 'session');
    expect(resume).toHaveLength(1);
    expect(resume[0].id).toBe('session:100');
  });

  it('ended session is excluded from resume group', () => {
    const snap: PaletteSnapshot = {
      ...defaultSnap(),
      projects: [project({})],
      sessions: [session({ status: 'ended' })],
    };
    const items = buildPaletteItems(snap, defaultCb());
    expect(items.find((i) => i.group === 'session')).toBeUndefined();
  });

  it('a session whose terminal tab is open is treated as already-tabbed', () => {
    const term: SupportingTerminal = {
      id: 5,
      session_id: 100,
      pty_key: 'k',
      label: 'shell',
      created_at: '2026-01-01',
    };
    const snap: PaletteSnapshot = {
      ...defaultSnap(),
      projects: [project({})],
      sessions: [session({})],
      supportingTerminals: [term],
      activeTabs: [-5], // terminal tab only, no session tab
    };
    const items = buildPaletteItems(snap, defaultCb());
    expect(items.find((i) => i.group === 'session')).toBeUndefined();
  });
});

describe('buildPaletteItems — commands visibility', () => {
  it("hides 'Close Current Tab' when activeTabId is null", () => {
    const items = buildPaletteItems(defaultSnap(), defaultCb());
    expect(items.find((i) => i.id === 'cmd:close-tab')).toBeUndefined();
  });

  it("shows 'Close Current Tab' when activeTabId is set", () => {
    const snap = { ...defaultSnap(), activeTabId: 100 };
    const items = buildPaletteItems(snap, defaultCb());
    const item = items.find((i) => i.id === 'cmd:close-tab');
    expect(item).toBeDefined();
  });

  it("'Close Current Tab' delegates to closeTab callback with the active tab id", async () => {
    const cb = defaultCb();
    const snap = { ...defaultSnap(), activeTabId: -7 };
    const items = buildPaletteItems(snap, cb);
    await items.find((i) => i.id === 'cmd:close-tab')!.run();
    expect(cb.closeTab).toHaveBeenCalledWith(-7);
  });

  it("'Find in Terminal' appears only with a focused tab, and delegates to the store action", async () => {
    const cb = defaultCb();
    // Nothing focused — there is no scrollback to search.
    expect(
      buildPaletteItems(defaultSnap(), cb).find((i) => i.id === 'cmd:find-in-terminal'),
    ).toBeUndefined();

    const item = buildPaletteItems({ ...defaultSnap(), activeTabId: 100 }, cb).find(
      (i) => i.id === 'cmd:find-in-terminal',
    )!;
    await item.run();

    expect(cb.openTerminalSearch).toHaveBeenCalled();
  });

  it("'Mission Control' item toggles via toggleMissionControl and reflects state in label", async () => {
    const cb = defaultCb();
    const showItem = buildPaletteItems(defaultSnap(), cb).find(
      (i) => i.id === 'cmd:mission-control',
    )!;
    expect(showItem).toBeDefined();
    expect(showItem.label).toBe('Show Mission Control');
    await showItem.run();
    expect(cb.toggleMissionControl).toHaveBeenCalled();

    const hideItem = buildPaletteItems(
      { ...defaultSnap(), missionControlActive: true },
      defaultCb(),
    ).find((i) => i.id === 'cmd:mission-control')!;
    expect(hideItem.label).toBe('Hide Mission Control');
  });

  it("'Attention Inbox' item toggles via toggleAttentionInbox and reflects state in label", async () => {
    const cb = defaultCb();
    const showItem = buildPaletteItems(defaultSnap(), cb).find(
      (i) => i.id === 'cmd:attention-inbox',
    )!;
    expect(showItem).toBeDefined();
    expect(showItem.label).toBe('Show Attention Inbox');
    await showItem.run();
    expect(cb.toggleAttentionInbox).toHaveBeenCalled();

    const hideItem = buildPaletteItems(
      { ...defaultSnap(), attentionInboxActive: true },
      defaultCb(),
    ).find((i) => i.id === 'cmd:attention-inbox')!;
    expect(hideItem.label).toBe('Hide Attention Inbox');
  });

  it("hides 'Spawn Shell' when no session is selected", () => {
    const items = buildPaletteItems(defaultSnap(), defaultCb());
    expect(items.find((i) => i.id === 'cmd:spawn-shell')).toBeUndefined();
  });

  it("shows 'Spawn Shell' for a session selection and routes to spawnShell", async () => {
    const cb = defaultCb();
    const snap: PaletteSnapshot = {
      ...defaultSnap(),
      selection: { kind: 'session', id: 42 },
    };
    const items = buildPaletteItems(snap, cb);
    const item = items.find((i) => i.id === 'cmd:spawn-shell');
    expect(item).toBeDefined();
    await item!.run();
    expect(cb.spawnShell).toHaveBeenCalledWith(42);
  });

  it("hides 'Zoom Pane' with one pane, shows it split, and flips label while zoomed", async () => {
    const cb = defaultCb();
    expect(
      buildPaletteItems({ ...defaultSnap(), paneCount: 1 }, cb).find(
        (i) => i.id === 'cmd:zoom-pane',
      ),
    ).toBeUndefined();

    const item = buildPaletteItems({ ...defaultSnap(), paneCount: 2 }, cb).find(
      (i) => i.id === 'cmd:zoom-pane',
    )!;
    expect(item).toBeDefined();
    expect(item.label).toBe('Zoom Pane');
    await item.run();
    expect(cb.toggleZoomPane).toHaveBeenCalled();

    const zoomedItem = buildPaletteItems(
      { ...defaultSnap(), paneCount: 2, zoomedTabId: 5 },
      cb,
    ).find((i) => i.id === 'cmd:zoom-pane')!;
    expect(zoomedItem.label).toBe('Unzoom Pane');
  });

  it("shows 'Manage Prompt Templates' always, and 'Insert Prompt Template…' only with a focused session", async () => {
    const cb = defaultCb();
    const noSession = buildPaletteItems(defaultSnap(), cb);
    expect(noSession.find((i) => i.id === 'cmd:manage-prompt-templates')).toBeDefined();
    expect(noSession.find((i) => i.id === 'cmd:insert-prompt-template')).toBeUndefined();

    const withSession = buildPaletteItems({ ...defaultSnap(), activeSessionId: 7 }, cb).find(
      (i) => i.id === 'cmd:insert-prompt-template',
    )!;
    expect(withSession).toBeDefined();
    await withSession.run();
    expect(cb.onOpenPromptTemplates).toHaveBeenCalledWith('insert');

    await noSession.find((i) => i.id === 'cmd:manage-prompt-templates')!.run();
    expect(cb.onOpenPromptTemplates).toHaveBeenCalledWith('manage');
  });

  it("always shows 'Broadcast Prompt…' and delegates to onOpenBroadcast", async () => {
    const cb = defaultCb();
    const item = buildPaletteItems(defaultSnap(), cb).find((i) => i.id === 'cmd:broadcast-prompt')!;
    expect(item).toBeDefined();
    await item.run();
    expect(cb.onOpenBroadcast).toHaveBeenCalled();
  });

  it("hides 'Favorite/Unfavorite' when no project is selected", () => {
    const items = buildPaletteItems(defaultSnap(), defaultCb());
    expect(items.find((i) => i.id === 'cmd:toggle-favorite')).toBeUndefined();
  });

  it("shows 'Favorite' when project selected and not yet a favorite", () => {
    const snap: PaletteSnapshot = {
      ...defaultSnap(),
      projects: [project({})],
      selection: { kind: 'project', id: 1 },
      favoriteProjectIds: [],
    };
    const item = buildPaletteItems(snap, defaultCb()).find((i) => i.id === 'cmd:toggle-favorite');
    expect(item).toBeDefined();
    expect(item!.label.toLowerCase()).toContain('favorite');
    expect(item!.label.toLowerCase()).not.toContain('unfavorite');
  });

  it("shows 'Unfavorite' when project is already favorite", () => {
    const snap: PaletteSnapshot = {
      ...defaultSnap(),
      projects: [project({})],
      selection: { kind: 'project', id: 1 },
      favoriteProjectIds: [1],
    };
    const item = buildPaletteItems(snap, defaultCb()).find((i) => i.id === 'cmd:toggle-favorite');
    expect(item).toBeDefined();
    expect(item!.label.toLowerCase()).toContain('unfavorite');
  });
});

describe('buildPaletteItems — settings toggles', () => {
  it('reflects current copy_on_select state in the label', () => {
    const onSnap: PaletteSnapshot = {
      ...defaultSnap(),
      appearance: { ...DEFAULT_APPEARANCE, copy_on_select: true },
    };
    const offSnap: PaletteSnapshot = {
      ...defaultSnap(),
      appearance: { ...DEFAULT_APPEARANCE, copy_on_select: false },
    };
    const onItem = buildPaletteItems(onSnap, defaultCb()).find(
      (i) => i.id === 'setting:copy_on_select',
    )!;
    const offItem = buildPaletteItems(offSnap, defaultCb()).find(
      (i) => i.id === 'setting:copy_on_select',
    )!;
    expect(onItem.label).toContain('(on)');
    expect(offItem.label).toContain('(off)');
  });

  it('running the toggle calls setAppearance with the inverted bool', async () => {
    const cb = defaultCb();
    const snap: PaletteSnapshot = {
      ...defaultSnap(),
      appearance: { ...DEFAULT_APPEARANCE, normalize_on_copy: true },
    };
    const item = buildPaletteItems(snap, cb).find((i) => i.id === 'setting:normalize_on_copy')!;
    await item.run();
    const arg = (cb.setAppearance as unknown as { mock: { calls: AppearanceConfig[][] } }).mock
      .calls[0][0];
    expect(arg.normalize_on_copy).toBe(false);
  });

  it('desktop notifications toggle inverts and calls setNotifications', async () => {
    const cb = defaultCb();
    const snap: PaletteSnapshot = {
      ...defaultSnap(),
      notifications: { ...DEFAULT_NOTIFICATIONS, enabled: false },
    };
    const item = buildPaletteItems(snap, cb).find((i) => i.id === 'setting:notifications_enabled')!;
    await item.run();
    const arg = (cb.setNotifications as unknown as { mock: { calls: NotificationsConfig[][] } })
      .mock.calls[0][0];
    expect(arg.enabled).toBe(true);
  });
});

describe('buildPaletteItems — recent projects', () => {
  it('emits one recent item per entry', () => {
    const snap: PaletteSnapshot = {
      ...defaultSnap(),
      recentProjects: [
        {
          project: project({ id: 9, name: 'old-app', path: '/Users/alice/code/old-app' }),
          latest_session: session({ id: 900, project_id: 9, tool: 'codex' }),
          last_active_at: '2026-04-01T00:00:00Z',
        },
      ],
    };
    const items = buildPaletteItems(snap, defaultCb());
    const recent = items.filter((i) => i.group === 'recent');
    expect(recent).toHaveLength(1);
    expect(recent[0].label).toContain('old-app');
    // Labels render via toolDisplayName, so "codex" → "Codex".
    expect(recent[0].label).toContain('Codex');
  });
});

describe('buildPaletteItems — session transcripts', () => {
  const hit = (overrides: Partial<TranscriptSearchHit> = {}): TranscriptSearchHit => ({
    session_id: 42,
    project_id: 1,
    project_name: 'demo',
    tool: 'claude-code',
    title: null,
    started_at: '2026-07-27T10:00:00Z',
    match_count: 3,
    snippets: [{ line: 9, text: 'fixed the WAL pragma' }],
    ...overrides,
  });

  it('emits one row per matched session, labelled with project and tool', () => {
    const snap: PaletteSnapshot = {
      ...defaultSnap(),
      transcriptHits: [hit()],
      transcriptQuery: 'wal pragma',
    };
    const items = buildPaletteItems(snap, defaultCb());
    const row = items.find((i) => i.group === 'transcript');
    expect(row?.label).toBe('demo — Claude Code');
    expect(row?.hint).toBe('3 matches · fixed the WAL pragma');
  });

  it('marks the rows pre-matched so the fuzzy filter cannot drop them', () => {
    // The evidence for a transcript match is in the session output, which the
    // palette never sees; scoring the label would discard every hit whose
    // phrase isn't also in the project name.
    const snap: PaletteSnapshot = { ...defaultSnap(), transcriptHits: [hit()] };
    const row = buildPaletteItems(snap, defaultCb()).find((i) => i.group === 'transcript');
    expect(row?.preMatched).toBe(true);
  });

  it('opens the transcript viewer on the searched phrase rather than resuming', async () => {
    const cb = defaultCb();
    const snap: PaletteSnapshot = {
      ...defaultSnap(),
      transcriptHits: [hit({ session_id: 77 })],
      transcriptQuery: 'wal pragma',
    };
    const row = buildPaletteItems(snap, cb).find((i) => i.group === 'transcript');
    await row?.run();
    expect(cb.openTranscriptViewer).toHaveBeenCalledWith(77, 'wal pragma');
    expect(cb.openTab).not.toHaveBeenCalled();
  });

  it('emits nothing when the search returned no hits', () => {
    const items = buildPaletteItems(defaultSnap(), defaultCb());
    expect(items.some((i) => i.group === 'transcript')).toBe(false);
  });
});

describe('buildPaletteItems — projects', () => {
  it('emits one project item per project, with path in keywords for fuzzy match', () => {
    const snap: PaletteSnapshot = {
      ...defaultSnap(),
      projects: [project({ name: 'alpha', path: '/Users/alice/code/alpha' })],
    };
    const items = buildPaletteItems(snap, defaultCb());
    const projects = items.filter((i) => i.group === 'project');
    expect(projects).toHaveLength(1);
    expect(projects[0].keywords).toContain('/Users/alice/code/alpha');
  });
});

describe('buildPaletteItems — rescan external sessions', () => {
  it('registers the rescan action and calls the backend command when run', async () => {
    const items = buildPaletteItems(defaultSnap(), defaultCb());
    const rescan = items.find((i) => i.id === 'cmd:rescan-external');
    expect(rescan, 'palette must expose the rescan action').toBeTruthy();
    (invoke as unknown as ReturnType<typeof vi.fn>).mockClear();
    await rescan!.run();
    expect(invoke).toHaveBeenCalledWith('rescan_external_sessions');
  });
});
