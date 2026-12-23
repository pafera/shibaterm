import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { useDomainStore } from './domain';
import { useUiStore } from './ui';
import { Session } from '../types';

// Crafts a session row with sensible defaults so the test body can focus on
// just the `id` (and status, when relevant) without restating every field.
const makeSession = (id: number, status: Session['status'] = 'active'): Session => ({
  id,
  project_id: 1,
  tool: 'claude-code',
  pane_id: null,
  pid: null,
  cwd: '/x',
  bg_color: null,
  started_at: '2026-01-01T00:00:00Z',
  ended_at: null,
  status,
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
});

/// A store field that is a keyed map rather than a list, a scalar, or an
/// action. Arrays and functions are `object`/`function` to `typeof`, so both
/// are excluded explicitly.
const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/// Every `field.key` the store's id-keyed maps hold for any of `ids`.
///
/// Derived from the store's shape rather than from a written-down list of
/// maps: the per-entity runtime state is exactly the object-valued fields
/// keyed by an id, so a map added later is covered without anyone remembering
/// to extend the caller. Config sections are object-valued too, but they are
/// keyed by name and never by an id, so they cannot match.
const runtimeKeysFor = (ids: string[]): string[] => {
  const wanted = new Set(ids);
  return Object.entries(useDomainStore.getState())
    .filter(([, v]) => isPlainObject(v))
    .flatMap(([name, v]) =>
      Object.keys(v)
        .filter((k) => wanted.has(k))
        .map((k) => `${name}.${k}`),
    );
};

/// Clean slate, then populate every per-entity runtime map for sessions 5 and
/// 6 and terminals 11 and 12 — through the actions that own them, so the
/// fixture exercises the real write paths rather than a hand-built state blob.
const seedRuntimeMaps = () => {
  useDomainStore.setState({
    sessions: [],
    supportingTerminals: [],
    progressBySession: {},
    activityBySession: {},
    stateEnteredAt: {},
    stateDurations: {},
    terminalActiveProcesses: {},
  });
  useDomainStore.getState().setSessions([makeSession(5), makeSession(6)]);
  useDomainStore.getState().setSupportingTerminals([
    { id: 11, session_id: 5, pty_key: 'a', label: 'a', created_at: '2026-01-01T00:00:00Z' },
    { id: 12, session_id: 6, pty_key: 'b', label: 'b', created_at: '2026-01-01T00:00:00Z' },
  ]);
  for (const id of [5, 6]) {
    // Status first: leaving `active` is what clears the progress line, so the
    // other order would seed `progressBySession` and immediately drop it.
    useDomainStore.getState().updateSessionStatus(id, 'waiting');
    useDomainStore.getState().updateSessionProgress(id, 'thinking');
  }
  useDomainStore.getState().setSessionActivity({
    5: { kind: 'thinking', detail: null },
    6: { kind: 'thinking', detail: null },
  });
  for (const id of [11, 12]) useDomainStore.getState().setTerminalActiveProcess(id, 'vim');
};

describe('useDomainStore Immer mutations', () => {
  beforeEach(() => {
    // Reset the store between tests so seeded sessions from one test don't
    // bleed into the next. setSessions is the bulk-replace setter; combined
    // with the empty-array reset it gives each test a clean slate.
    useDomainStore.setState({ sessions: [], progressBySession: {}, stateEnteredAt: {} });
  });

  it('updateSessionStatus mutates only the targeted session, preserving identity of the other 99', () => {
    // Seed 100 sessions. With the prior non-Immer implementation, updating a
    // single session called `sessions.map(...)` which produced a brand-new
    // array AND brand-new objects for every entry — every selector that
    // subscribed to `sessions` re-rendered every consumer per status flip.
    const seeded: Session[] = Array.from({ length: 100 }, (_, i) => makeSession(i + 1));
    useDomainStore.getState().setSessions(seeded);
    const before = useDomainStore.getState().sessions;
    expect(before).toHaveLength(100);

    useDomainStore.getState().updateSessionStatus(42, 'ended');

    const after = useDomainStore.getState().sessions;
    expect(after).toHaveLength(100);
    // The targeted session is referentially different — Immer drafted it
    // because we mutated it.
    expect(after[41]).not.toBe(before[41]);
    expect(after[41].status).toBe('ended');
    // Every OTHER session keeps its identity — that's the point of Immer's
    // structural sharing and what stops per-session updates from invalidating
    // every memoized selector that reads `sessions`.
    for (let i = 0; i < 100; i++) {
      if (i === 41) continue;
      expect(after[i], `session at index ${i} should be unchanged by ref`).toBe(before[i]);
    }
  });

  it('updateSessionProgress sets a line, and a null clears it', () => {
    const store = useDomainStore.getState();
    store.updateSessionProgress(7, '· Determining… (16s · 582 tokens)');
    expect(useDomainStore.getState().progressBySession[7]).toBe(
      '· Determining… (16s · 582 tokens)',
    );
    // Explicit clear (backend emits null when the turn finishes).
    store.updateSessionProgress(7, null);
    expect(useDomainStore.getState().progressBySession[7]).toBeUndefined();
  });

  it('updateSessionStatus stamps stateEnteredAt with the current time', () => {
    useDomainStore.getState().setSessions([makeSession(3, 'active')]);

    // Capture a lower bound immediately before the status flip; the stamp the
    // action writes must be at or after this instant.
    const before = Date.now();
    useDomainStore.getState().updateSessionStatus(3, 'waiting');

    const stamp = useDomainStore.getState().stateEnteredAt[3];
    expect(typeof stamp).toBe('number');
    expect(stamp).toBeGreaterThanOrEqual(before);
  });

  it('updateSessionStatus drops the progress line when a session leaves active', () => {
    useDomainStore.getState().setSessions([makeSession(7, 'active')]);
    useDomainStore.getState().updateSessionProgress(7, '· Working… (3s)');
    expect(useDomainStore.getState().progressBySession[7]).toBeDefined();

    useDomainStore.getState().updateSessionStatus(7, 'waiting');
    expect(
      useDomainStore.getState().progressBySession[7],
      'a non-active status must clear any lingering progress line',
    ).toBeUndefined();
  });
});

describe('updateSessionStatus and pendingRestoreResume', () => {
  beforeEach(() => {
    useDomainStore.setState({ sessions: [], progressBySession: {}, stateEnteredAt: {} });
    useUiStore.setState({ pendingRestoreResume: [] });
  });

  // `pendingRestoreResume` is what keeps a restored dormant tab on screen, so a
  // membership that outlives the resume would later hold an ended session's tab
  // open too. Any path to a live status must drop it — including ones that
  // never touch useLazyRestoreResume, like the sidebar's resume button or a
  // monitor-observed transition.
  it.each(['active', 'waiting'] as const)(
    'clears a restored session from pendingRestoreResume on transition to %s',
    (status) => {
      useDomainStore.getState().setSessions([makeSession(4, 'crashed')]);
      useUiStore.setState({ pendingRestoreResume: [4, 9] });

      useDomainStore.getState().updateSessionStatus(4, status);

      expect(useUiStore.getState().pendingRestoreResume).toEqual([9]);
    },
  );

  it('leaves pendingRestoreResume alone when a session goes to a dead status', () => {
    useDomainStore.getState().setSessions([makeSession(4, 'active')]);
    useUiStore.setState({ pendingRestoreResume: [4] });

    useDomainStore.getState().updateSessionStatus(4, 'ended');

    expect(useUiStore.getState().pendingRestoreResume).toEqual([4]);
  });

  it('does not reallocate pendingRestoreResume for an unrelated session', () => {
    useDomainStore.getState().setSessions([makeSession(1, 'crashed')]);
    useUiStore.setState({ pendingRestoreResume: [9] });
    const before = useUiStore.getState().pendingRestoreResume;

    // Runs on every monitor-driven status change, so the no-op path must not
    // produce a new array and re-render every subscriber.
    useDomainStore.getState().updateSessionStatus(1, 'active');

    expect(useUiStore.getState().pendingRestoreResume).toBe(before);
  });
});

describe('updateSessionTitle', () => {
  beforeEach(() => {
    useDomainStore.setState({ sessions: [] });
  });

  it('accepts null and clears a previously-set title', () => {
    const withTitle: Session = { ...makeSession(1), title: 'my session' };
    useDomainStore.getState().setSessions([withTitle]);

    useDomainStore.getState().updateSessionTitle(1, null);

    expect(useDomainStore.getState().sessions[0].title).toBeNull();
  });
});

// The unread marker spans both stores by design: the flag is domain state
// (reconciled against the session list) but the question it answers — was
// anything showing this session? — is UI state. These pin the policy at the
// seam rather than in either store alone.
describe('unread marker', () => {
  beforeEach(() => {
    useDomainStore.setState({ sessions: [], unreadSessions: {}, stateEnteredAt: {} });
    useUiStore.setState({ activeTabId: null, splitPanes: [] });
  });

  it('marks a session that finished a turn with nothing showing it', () => {
    useDomainStore.getState().setSessions([makeSession(4, 'active')]);

    useDomainStore.getState().updateSessionStatus(4, 'waiting');

    expect(useDomainStore.getState().unreadSessions[4]).toBe(true);
  });

  it('does not mark the session the user is looking at', () => {
    useDomainStore.getState().setSessions([makeSession(4, 'active')]);
    useUiStore.setState({ activeTabId: 4 });

    useDomainStore.getState().updateSessionStatus(4, 'waiting');

    expect(useDomainStore.getState().unreadSessions[4]).toBeUndefined();
  });

  // A tab holding a pane is on screen even though it is not the focused one,
  // which is the case `activeTabId` alone would get wrong.
  it('does not mark a session visible in a split pane', () => {
    useDomainStore.getState().setSessions([makeSession(4, 'active')]);
    useUiStore.setState({
      activeTabId: 9,
      splitPanes: [
        { tabId: 9, flex: 1 },
        { tabId: 4, flex: 1 },
      ],
    });

    useDomainStore.getState().updateSessionStatus(4, 'waiting');

    expect(useDomainStore.getState().unreadSessions[4]).toBeUndefined();
  });

  // Termination is what the notify-on-finish notification is for; the dot marks
  // a turn the user can still pick up.
  it.each(['ended', 'crashed'] as const)('does not mark a session that %s', (status) => {
    useDomainStore.getState().setSessions([makeSession(4, 'active')]);

    useDomainStore.getState().updateSessionStatus(4, status);

    expect(useDomainStore.getState().unreadSessions[4]).toBeUndefined();
  });

  // Only the turn boundary. A waiting session the monitor re-reports as waiting
  // has not finished anything since the last time it was looked at.
  it('does not mark a transition that did not come from active', () => {
    useDomainStore.getState().setSessions([makeSession(4, 'ended')]);

    useDomainStore.getState().updateSessionStatus(4, 'waiting');

    expect(useDomainStore.getState().unreadSessions[4]).toBeUndefined();
  });

  it('clears when the session goes active again', () => {
    useDomainStore.getState().setSessions([makeSession(4, 'active')]);
    useDomainStore.getState().updateSessionStatus(4, 'waiting');

    useDomainStore.getState().updateSessionStatus(4, 'active');

    expect(useDomainStore.getState().unreadSessions[4]).toBeUndefined();
  });

  it('clears when the tab takes focus', () => {
    useDomainStore.getState().setSessions([makeSession(4, 'active')]);
    useDomainStore.getState().updateSessionStatus(4, 'waiting');

    useUiStore.getState().setActiveTab(4);

    expect(useDomainStore.getState().unreadSessions[4]).toBeUndefined();
  });

  // The sidebar re-renders on this map's identity and the monitor drives status
  // every couple of seconds, so both no-op paths have to write nothing at all.
  it('writes nothing when the flag is already what it would be set to', () => {
    useDomainStore.getState().setSessions([makeSession(4, 'active')]);
    useDomainStore.getState().updateSessionStatus(4, 'waiting');
    const before = useDomainStore.getState().unreadSessions;

    useDomainStore.getState().markSessionUnread(4);
    expect(useDomainStore.getState().unreadSessions).toBe(before);

    useDomainStore.getState().clearSessionUnread(999);
    expect(useDomainStore.getState().unreadSessions).toBe(before);
  });
});

// The domain store no longer writes UI state directly; it emits a DomainEvent
// and `stores/ui.ts` decides what focus and selection should become. These lock
// in the behaviour across that seam — a handler that stops being registered, or
// a policy that quietly changes, would otherwise surface only as an odd tab
// switch in a component none of these suites cover.
describe('domain → UI event channel', () => {
  beforeEach(() => {
    useDomainStore.setState({
      sessions: [],
      supportingTerminals: [],
      projects: [],
      activeTabs: [],
      favoriteProjectIds: [],
      progressBySession: {},
      stateEnteredAt: {},
    });
    useUiStore.setState({
      activeTabId: null,
      lastActiveTabByProject: {},
      selection: { kind: 'none' },
      terminalSearchTabId: null,
      // Reset with the rest: a leftover reap suppresses selection rehoming, so
      // one test's dormancy state would decide another's outcome.
      pendingRestoreResume: [],
      reapedSessions: {},
    });
  });

  it('openTab focuses the new tab and records it against its project', () => {
    useDomainStore.getState().setSessions([makeSession(5)]);

    useDomainStore.getState().openTab(5);

    expect(useDomainStore.getState().activeTabs).toEqual([5]);
    expect(useUiStore.getState().activeTabId).toBe(5);
    // project_id 1 comes from makeSession — the per-project memory is what lets
    // App.tsx restore "where you were" on a project switch.
    expect(useUiStore.getState().lastActiveTabByProject[1]).toBe(5);
  });

  it('closeTab leaves focus alone when a different tab was closed', () => {
    useDomainStore.getState().setSessions([makeSession(5), makeSession(6)]);
    useDomainStore.getState().openTab(5);
    useDomainStore.getState().openTab(6);
    expect(useUiStore.getState().activeTabId).toBe(6);

    useDomainStore.getState().closeTab(5);

    expect(useUiStore.getState().activeTabId).toBe(6);
  });

  it('closeTab falls back to the last remaining tab when the focused tab was closed', () => {
    useDomainStore.getState().setSessions([makeSession(5), makeSession(6)]);
    useDomainStore.getState().openTab(5);
    useDomainStore.getState().openTab(6);

    useDomainStore.getState().closeTab(6);

    expect(useUiStore.getState().activeTabId).toBe(5);
  });

  it('closeTab clears focus when nothing is left', () => {
    useDomainStore.getState().setSessions([makeSession(5)]);
    useDomainStore.getState().openTab(5);

    useDomainStore.getState().closeTab(5);

    expect(useUiStore.getState().activeTabId).toBeNull();
  });

  it('closeTab drops an open terminal search on the tab it closed, and only that one', () => {
    useDomainStore.getState().setSessions([makeSession(5), makeSession(6)]);
    useDomainStore.getState().openTab(5);
    useDomainStore.getState().openTab(6);
    useUiStore.getState().openTerminalSearch();
    expect(useUiStore.getState().terminalSearchTabId).toBe(6);

    useDomainStore.getState().closeTab(5);
    expect(useUiStore.getState().terminalSearchTabId).toBe(6);

    // Reopening tab 6 later must not resurrect the bar, so the id cannot linger.
    useDomainStore.getState().closeTab(6);
    expect(useUiStore.getState().terminalSearchTabId).toBeNull();
  });

  it('removeSessionTabs moves focus to the caller-preferred tab even when focus survived', () => {
    // The asymmetry with closeTab is deliberate: closeSessionImpl has already
    // picked the most-recently-opened *live* tab to land on.
    useDomainStore.getState().setSessions([makeSession(5), makeSession(6), makeSession(7)]);
    useDomainStore.getState().openTab(5);
    useDomainStore.getState().openTab(6);
    useDomainStore.getState().openTab(7);
    expect(useUiStore.getState().activeTabId).toBe(7);

    useDomainStore.getState().removeSessionTabs(6, [], 5);

    expect(useDomainStore.getState().activeTabs).toEqual([5, 7]);
    expect(useUiStore.getState().activeTabId).toBe(5);
  });

  it('removeSessionTabs falls back to the last remaining tab when the preferred tab was itself removed', () => {
    useDomainStore.getState().setSessions([makeSession(5), makeSession(6)]);
    useDomainStore.getState().openTab(5);
    useDomainStore.getState().openTab(6);

    useDomainStore.getState().removeSessionTabs(6, [], 6);

    expect(useUiStore.getState().activeTabId).toBe(5);
  });

  it('removeSession drops the tab, rehomes focus, and clears a selection pointing at it', () => {
    useDomainStore.getState().setSessions([makeSession(5), makeSession(6)]);
    useDomainStore.getState().openTab(5);
    useDomainStore.getState().openTab(6);
    useUiStore.setState({ selection: { kind: 'session', id: 6 } });

    useDomainStore.getState().removeSession(6);

    expect(useDomainStore.getState().activeTabs).toEqual([5]);
    expect(useUiStore.getState().activeTabId).toBe(5);
    expect(useUiStore.getState().selection).toEqual({ kind: 'none' });
  });

  it('removeProject clears its tab memory and a selection pointing at one of its sessions', () => {
    useDomainStore.setState({
      projects: [
        {
          id: 1,
          name: 'p',
          path: '/x',
          bg_color: null,
          terminal_theme: null,
          discovered: false,
          auto_accept: false,
          transcripts_enabled: null,
          notifications_mode: null,
          created_at: '2026-01-01T00:00:00Z',
          updated_at: '2026-01-01T00:00:00Z',
          workspace: null,
          archived: false,
        },
      ],
    });
    useDomainStore.getState().setSessions([makeSession(5)]);
    useDomainStore.getState().openTab(5);
    useUiStore.setState({ selection: { kind: 'session', id: 5 } });
    expect(useUiStore.getState().lastActiveTabByProject[1]).toBe(5);

    useDomainStore.getState().removeProject(1);

    expect(useDomainStore.getState().activeTabs).toEqual([]);
    expect(useUiStore.getState().activeTabId).toBeNull();
    expect(useUiStore.getState().lastActiveTabByProject[1]).toBeUndefined();
    expect(useUiStore.getState().selection).toEqual({ kind: 'none' });
  });

  it('removing a project leaves no runtime map keyed on anything it owned', () => {
    useDomainStore.getState().setSessions([makeSession(5), makeSession(6)]);
    useDomainStore.getState().setSupportingTerminals([
      { id: 11, session_id: 5, pty_key: 'a', label: 'a', created_at: '2026-01-01T00:00:00Z' },
      { id: 12, session_id: 6, pty_key: 'b', label: 'b', created_at: '2026-01-01T00:00:00Z' },
    ]);
    // Populate every per-entity map through the actions that own them, so the
    // test exercises the real write paths rather than a hand-built state blob.
    for (const id of [5, 6]) {
      // Status first: leaving `active` is what clears the progress line, so the
      // other order would seed `progressBySession` and immediately drop it.
      useDomainStore.getState().updateSessionStatus(id, 'waiting_for_input');
      useDomainStore.getState().updateSessionProgress(id, 'thinking');
    }
    useDomainStore.getState().setSessionActivity({
      5: { kind: 'thinking', detail: null },
      6: { kind: 'thinking', detail: null },
    });
    for (const id of [11, 12]) useDomainStore.getState().setTerminalActiveProcess(id, 'vim');

    const owned = new Set(['5', '6', '11', '12']);
    const populated = Object.entries(useDomainStore.getState()).filter(
      ([, v]) => isPlainObject(v) && Object.keys(v).some((k) => owned.has(k)),
    );
    // Guards the assertion below against passing because nothing was seeded.
    expect(populated.map(([k]) => k).sort()).toEqual([
      'activityBySession',
      'progressBySession',
      'stateDurations',
      'stateEnteredAt',
      'terminalActiveProcesses',
    ]);

    useDomainStore.getState().removeProject(1);

    // Derived rather than a written-down list of maps: the store's per-entity
    // runtime state is exactly its object-valued fields keyed by id, so a map
    // added later is covered here without anyone remembering to extend the
    // cleanup *or* the test. Config sections are object-valued too, but they
    // are keyed by name and never by an id, so they cannot match.
    const leaked = Object.entries(useDomainStore.getState())
      .filter(([, v]) => isPlainObject(v))
      .flatMap(([name, v]) =>
        Object.keys(v)
          .filter((k) => owned.has(k))
          .map((k) => `${name}.${k}`),
      );
    expect(leaked).toEqual([]);
  });

  it('a session ending rehomes a selection that pointed at it', () => {
    useDomainStore.getState().setSessions([makeSession(5), makeSession(6)]);
    useDomainStore.getState().openTab(5);
    useDomainStore.getState().openTab(6);
    useUiStore.setState({ selection: { kind: 'session', id: 6 } });

    useDomainStore.getState().updateSessionStatus(6, 'ended');

    // Derived from the post-mutation domain snapshot, so it must not still be
    // the session that just ended.
    expect(useUiStore.getState().selection).not.toEqual({ kind: 'session', id: 6 });
  });

  // A reap writes `ended` so the tab can go dormant, but the session has not
  // gone anywhere — the row is still there and one click from `--resume`.
  // Rehoming picks a project from the last remaining tab, so with tabs open in
  // more than one project this swapped the whole visible tab set while the
  // user was in another app.
  it('a reaped session keeps the selection that pointed at it', () => {
    useDomainStore.getState().setSessions([makeSession(5), makeSession(6)]);
    useDomainStore.getState().openTab(5);
    useDomainStore.getState().openTab(6);
    useUiStore.setState({ selection: { kind: 'session', id: 6 } });
    useUiStore.getState().markSessionReaped(6, 120);

    useDomainStore.getState().updateSessionStatus(6, 'ended');

    expect(useUiStore.getState().selection).toEqual({ kind: 'session', id: 6 });
  });

  it('a session ending leaves an unrelated selection untouched', () => {
    useDomainStore.getState().setSessions([makeSession(5), makeSession(6)]);
    useUiStore.setState({ selection: { kind: 'session', id: 5 } });

    useDomainStore.getState().updateSessionStatus(6, 'ended');

    expect(useUiStore.getState().selection).toEqual({ kind: 'session', id: 5 });
  });
});

describe('reorderTabs', () => {
  beforeEach(() => {
    useDomainStore.setState({ activeTabs: [1, 2, 3, 4, 5] });
  });

  it('reorders the visible subsequence in place, leaving hidden tabs untouched', () => {
    // Sidebar filtered to a project whose tabs are only 1 and 2 — 3, 4, 5
    // belong to other projects and never appear in the dragged list.
    useDomainStore.getState().reorderTabs([2, 1]);

    expect(useDomainStore.getState().activeTabs).toEqual([2, 1, 3, 4, 5]);
  });

  it('refuses an id that is not already in activeTabs', () => {
    useDomainStore.getState().reorderTabs([2, 1, 99]);

    expect(useDomainStore.getState().activeTabs).toEqual([1, 2, 3, 4, 5]);
  });

  it('refuses a list with a duplicate id', () => {
    useDomainStore.getState().reorderTabs([1, 1]);

    expect(useDomainStore.getState().activeTabs).toEqual([1, 2, 3, 4, 5]);
  });
});

describe('time-in-state accumulation', () => {
  beforeEach(() => {
    useDomainStore.setState({
      sessions: [],
      progressBySession: {},
      stateEnteredAt: {},
      stateDurations: {},
    });
    vi.useRealTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('banks each interval against the status that was left', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-27T10:00:00Z'));
    useDomainStore.getState().setSessions([makeSession(1, 'active')]);
    // First transition has no prior stamp, so nothing is banked — it only
    // establishes when "waiting" began.
    useDomainStore.getState().updateSessionStatus(1, 'waiting');
    expect(useDomainStore.getState().stateDurations[1]).toEqual({});

    vi.setSystemTime(new Date('2026-07-27T10:05:00Z'));
    useDomainStore.getState().updateSessionStatus(1, 'active');
    expect(useDomainStore.getState().stateDurations[1]).toEqual({ waiting: 5 * 60_000 });

    vi.setSystemTime(new Date('2026-07-27T10:12:00Z'));
    useDomainStore.getState().updateSessionStatus(1, 'waiting');
    expect(useDomainStore.getState().stateDurations[1]).toEqual({
      waiting: 5 * 60_000,
      active: 7 * 60_000,
    });
  });

  it('keeps the totals after the session ends', () => {
    // Both maps have a reader that needs them past the end: SessionStats renders
    // the working/waiting split for a finished session, and reconcileSessions
    // reads the stamp to tell an `ended` event that raced a scan from one the
    // scan superseded. Clearing them on the ending transition blanks the panel
    // and lets an in-flight scan revive the session.
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-27T10:00:00Z'));
    useDomainStore.getState().setSessions([makeSession(1, 'active')]);
    useDomainStore.getState().updateSessionStatus(1, 'waiting');
    vi.setSystemTime(new Date('2026-07-27T10:05:00Z'));
    useDomainStore.getState().updateSessionStatus(1, 'active');
    vi.setSystemTime(new Date('2026-07-27T10:12:00Z'));

    useDomainStore.getState().updateSessionStatus(1, 'ended');

    expect(useDomainStore.getState().stateDurations[1]).toEqual({
      waiting: 5 * 60_000,
      active: 7 * 60_000,
    });
    expect(useDomainStore.getState().stateEnteredAt[1]).toBe(Date.parse('2026-07-27T10:12:00Z'));
  });

  it('forgets the totals when the session is removed', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-27T10:00:00Z'));
    useDomainStore.getState().setSessions([makeSession(1, 'active')]);
    useDomainStore.getState().updateSessionStatus(1, 'waiting');
    vi.setSystemTime(new Date('2026-07-27T10:05:00Z'));
    useDomainStore.getState().updateSessionStatus(1, 'active');
    expect(useDomainStore.getState().stateDurations[1]).toBeDefined();

    useDomainStore.getState().removeSession(1);
    expect(useDomainStore.getState().stateDurations[1]).toBeUndefined();
  });
});

describe('reconcileSessions status ordering', () => {
  beforeEach(() => {
    useDomainStore.setState({ sessions: [], progressBySession: {}, stateEnteredAt: {} });
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps a status event that landed after the scan was issued', () => {
    vi.setSystemTime(new Date('2026-07-27T10:00:00Z'));
    useDomainStore.getState().setSessions([makeSession(1, 'active')]);

    const scanStartedAt = Date.now();
    // The event races the in-flight scan: it is applied after the backend read
    // the row, so the store holds the newer truth.
    vi.setSystemTime(new Date('2026-07-27T10:00:01Z'));
    useDomainStore.getState().updateSessionStatus(1, 'waiting');

    useDomainStore.getState().reconcileSessions([makeSession(1, 'active')], scanStartedAt);
    expect(useDomainStore.getState().sessions[0].status).toBe('waiting');
  });

  // The reverse race, which the unconditional store-wins rule got wrong: the
  // exit event was dropped or missed during listener registration, so the
  // store's 'active' is older than the scan and must lose to it. Otherwise no
  // mechanism can ever correct the status and the session stays green forever.
  it('takes the scan when the store status predates it', () => {
    vi.setSystemTime(new Date('2026-07-27T10:00:00Z'));
    useDomainStore.getState().setSessions([makeSession(1, 'ended')]);
    useDomainStore.getState().updateSessionStatus(1, 'active');

    vi.setSystemTime(new Date('2026-07-27T10:00:05Z'));
    const scanStartedAt = Date.now();
    useDomainStore.getState().reconcileSessions([makeSession(1, 'ended')], scanStartedAt);
    expect(useDomainStore.getState().sessions[0].status).toBe('ended');
  });

  it('takes the scan for a session that never saw a status event', () => {
    vi.setSystemTime(new Date('2026-07-27T10:00:00Z'));
    useDomainStore.getState().setSessions([makeSession(1, 'active')]);
    useDomainStore.getState().reconcileSessions([makeSession(1, 'ended')], Date.now());
    expect(useDomainStore.getState().sessions[0].status).toBe('ended');
  });

  it('takes every non-status field from the scan regardless of which status wins', () => {
    vi.setSystemTime(new Date('2026-07-27T10:00:00Z'));
    useDomainStore.getState().setSessions([makeSession(1, 'active')]);
    const scanStartedAt = Date.now();
    vi.setSystemTime(new Date('2026-07-27T10:00:01Z'));
    useDomainStore.getState().updateSessionStatus(1, 'waiting');

    const scanned = { ...makeSession(1, 'active'), title: 'from the scan' };
    useDomainStore.getState().reconcileSessions([scanned], scanStartedAt);
    const [session] = useDomainStore.getState().sessions;
    expect(session.status).toBe('waiting');
    expect(session.title).toBe('from the scan');
  });

  it('drops sessions the scan no longer reports and adds new ones as-is', () => {
    vi.setSystemTime(new Date('2026-07-27T10:00:00Z'));
    useDomainStore.getState().setSessions([makeSession(1, 'active')]);
    useDomainStore.getState().reconcileSessions([makeSession(2, 'ended')], Date.now());
    expect(useDomainStore.getState().sessions.map((s) => s.id)).toEqual([2]);
  });

  // A rescan that found nothing new is the common case, and it used to hand
  // every subscriber a new array and 100 new objects — re-running every memo
  // keyed on `sessions` (five in Sidebar alone, plus one per mounted terminal
  // tab) for no change at all.
  it('a scan reporting identical rows leaves every identity intact', () => {
    vi.setSystemTime(new Date('2026-07-27T10:00:00Z'));
    const seeded = Array.from({ length: 100 }, (_, i) => makeSession(i + 1));
    useDomainStore.getState().setSessions(seeded);
    const before = useDomainStore.getState().sessions;
    const beforeRoot = useDomainStore.getState();

    useDomainStore.getState().reconcileSessions(
      Array.from({ length: 100 }, (_, i) => makeSession(i + 1)),
      Date.now(),
    );

    expect(useDomainStore.getState().sessions).toBe(before);
    // Nothing was written at all, so zustand never notified: the store root is
    // the same object, which is what makes the whole subscriber tree skip.
    expect(useDomainStore.getState()).toBe(beforeRoot);
  });

  it('drops the runtime maps of a session the scan no longer reports', () => {
    vi.setSystemTime(new Date('2026-07-27T10:00:00Z'));
    seedRuntimeMaps();
    expect(runtimeKeysFor(['5'])).not.toEqual([]);

    useDomainStore.getState().reconcileSessions([makeSession(6)], Date.now());

    // Session 5 left the list without going through `removeSession`, which is
    // exactly what an age purge, a replace-mode import, and a reload after undo
    // all do. Derived rather than a written-down list of maps, so a map added
    // later is covered without anyone remembering to extend this.
    expect(runtimeKeysFor(['5'])).toEqual([]);
    // …and 6, which the scan still reports, keeps everything.
    expect(runtimeKeysFor(['6']).sort()).toEqual([
      'activityBySession.6',
      'progressBySession.6',
      'stateDurations.6',
      'stateEnteredAt.6',
      // The seed's active→waiting transition marks both sessions unread, since
      // no tab is focused in a store test — so the sweep gets exercised on this
      // map for free.
      'unreadSessions.6',
    ]);
  });

  it('a scan reporting the same rows writes nothing, populated maps included', () => {
    // The monitor reconciles roughly every two seconds. A prune that touched
    // the store on a scan that changed nothing would hand every subscriber a
    // new root on that cadence — the cost `syncListInPlace` exists to avoid.
    vi.setSystemTime(new Date('2026-07-27T10:00:00Z'));
    seedRuntimeMaps();
    const beforeRoot = useDomainStore.getState();

    useDomainStore.getState().reconcileSessions([makeSession(5), makeSession(6)], Date.now());

    expect(useDomainStore.getState()).toBe(beforeRoot);
  });

  it('a scan that changes one row leaves the other 99 identities intact', () => {
    vi.setSystemTime(new Date('2026-07-27T10:00:00Z'));
    useDomainStore
      .getState()
      .setSessions(Array.from({ length: 100 }, (_, i) => makeSession(i + 1)));
    const before = useDomainStore.getState().sessions;

    const scanned = Array.from({ length: 100 }, (_, i) => makeSession(i + 1));
    scanned[41] = { ...scanned[41], status: 'ended' };
    useDomainStore.getState().reconcileSessions(scanned, Date.now());

    const after = useDomainStore.getState().sessions;
    expect(after[41].status).toBe('ended');
    for (let i = 0; i < 100; i++) {
      if (i === 41) continue;
      expect(after[i], `session at index ${i} should be unchanged by ref`).toBe(before[i]);
    }
  });
});

// `removeSession` and `removeProject` clear the per-entity maps for the rows
// they take out, and their doc-comments say so. They are not the only way a row
// leaves: the bulk setters replace the whole list, and every key they orphaned
// used to survive for the life of the process.
describe('bulk setters reconcile the maps keyed on what they replaced', () => {
  it('setSessions drops the runtime maps of a session it no longer lists', () => {
    seedRuntimeMaps();
    expect(runtimeKeysFor(['5'])).not.toEqual([]);

    useDomainStore.getState().setSessions([makeSession(6)]);

    expect(runtimeKeysFor(['5'])).toEqual([]);
    expect(runtimeKeysFor(['6'])).not.toEqual([]);
    // The terminal maps are keyed by terminal id and are not this setter's to
    // reconcile — pruning them against session ids would clear all of them.
    expect(runtimeKeysFor(['11', '12']).sort()).toEqual([
      'terminalActiveProcesses.11',
      'terminalActiveProcesses.12',
    ]);
  });

  it('setSupportingTerminals drops the active process of a terminal it no longer lists', () => {
    seedRuntimeMaps();

    useDomainStore
      .getState()
      .setSupportingTerminals([
        { id: 12, session_id: 6, pty_key: 'b', label: 'b', created_at: '2026-01-01T00:00:00Z' },
      ]);

    expect(runtimeKeysFor(['11'])).toEqual([]);
    expect(runtimeKeysFor(['12'])).toEqual(['terminalActiveProcesses.12']);
    // Sessions are untouched: this setter knows nothing about them.
    expect(runtimeKeysFor(['5'])).not.toEqual([]);
  });

  it('replacing a list with the same rows writes nothing', () => {
    // `waiting` because that is the status the fixture leaves the rows in —
    // unlike `reconcileSessions`, this setter has no notion of a live status to
    // preserve, so an `active` row here would be a genuine change.
    seedRuntimeMaps();
    const beforeRoot = useDomainStore.getState();

    useDomainStore.getState().setSessions([makeSession(5, 'waiting'), makeSession(6, 'waiting')]);

    expect(useDomainStore.getState()).toBe(beforeRoot);
  });
});

describe('approval and stuck state', () => {
  beforeEach(() => {
    useDomainStore.setState({ sessions: [makeSession(1)], stuckSince: {} });
  });

  it('keeps the approval question only while waiting', () => {
    const { updateSessionStatus } = useDomainStore.getState();
    updateSessionStatus(1, 'waiting', 'Bash: rm -rf build');
    expect(useDomainStore.getState().sessions[0].pending_approval).toBe('Bash: rm -rf build');
    updateSessionStatus(1, 'active', 'ignored');
    expect(useDomainStore.getState().sessions[0].pending_approval).toBeNull();
    updateSessionStatus(1, 'waiting');
    expect(useDomainStore.getState().sessions[0].pending_approval).toBeNull();
  });

  it('marks, clears and hydrates stuck sessions, an event winning over the snapshot', () => {
    const { setSessionStuck, hydrateStuck } = useDomainStore.getState();
    setSessionStuck(1, 1000);
    hydrateStuck({ 1: 5, 2: 7 });
    expect(useDomainStore.getState().stuckSince).toEqual({ 1: 1000, 2: 7 });
    setSessionStuck(1, null);
    expect(useDomainStore.getState().stuckSince[1]).toBeUndefined();
  });
});
