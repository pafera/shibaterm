import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';
import {
  Project,
  Session,
  SupportingTerminal,
  TabId,
  AppearanceConfig,
  NotificationsConfig,
  NotificationMode,
  TranscriptsConfig,
  DormancyConfig,
  UpdatesConfig,
  BillingConfig,
  BudgetsConfig,
  DEFAULT_BILLING,
  DEFAULT_BUDGETS,
  DEFAULT_SESSION_DISCOVERY,
  DEFAULT_TERMINALS,
  SessionDiscoveryConfig,
  TerminalsConfig,
  DEFAULT_APPEARANCE,
  DEFAULT_NOTIFICATIONS,
  DEFAULT_TRANSCRIPTS,
  DEFAULT_DORMANCY,
  DEFAULT_UPDATES,
  DEFAULT_TERMINAL_PERMISSIONS,
  TerminalPermissionsConfig,
  NotificationPermissionState,
  SessionActivity,
  SessionContext,
} from '../types';
import { deletePtyBuffer } from '../lib/ptyBuffers';
import { listNeedsUpdate, shallowEqualRecord, syncListInPlace } from '../lib/listSync';
import { addElapsedToState, type StateDurations } from '../lib/metrics';
import type { ShortcutActionId, ShortcutOverrides } from '../lib/keybindings';
import { emitDomainEvent } from './domainEvents';

/**
 * Domain store: state synced, via initial-load IPC calls (list_projects, list_sessions, ...)
 * or backend event listeners in useTauriEvents.
 *
 * Tab orchestration (openTab/closeTab/...) lives here because the tab strip
 * is part of the domain — persisted via `save_tab_order` — but never touches
 * UI state: these actions announce what happened via `emitDomainEvent`, and
 * the UI store (which owns focus/selection) decides what it means. See
 * `stores/domainEvents.ts` for why the dependency runs that way and never back.
 */
export interface DomainState {
  projects: Project[];
  sessions: Session[];
  supportingTerminals: SupportingTerminal[];
  activeTabs: TabId[];
  favoriteProjectIds: number[];
  /// `[actions] favorites` from config.toml: rows pinned to the top of the
  /// status bar Actions menu, by action id so a rebind doesn't unpin them.
  favoriteActionIds: ShortcutActionId[];
  appearance: AppearanceConfig;
  notifications: NotificationsConfig;
  /// `[transcripts]` from config.toml; shared by the Privacy section and each
  /// project's tri-state override (which renders what "Default" means).
  transcripts: TranscriptsConfig;
  /// `[dormancy]` from config.toml; read/written immediately by Settings, like Privacy.
  dormancy: DormancyConfig;
  /// `[updates]` from config.toml; read by the Settings switch and
  /// `useUpdateCheck` (which gates its network call on it).
  updates: UpdatesConfig;
  /// `[terminal_permissions]` from config.toml; read by every pane's OSC 52
  /// handler and link click handler, written by the Privacy settings section.
  terminalPermissions: TerminalPermissionsConfig;
  /// Billing half of `[pricing]` from config.toml; shared by every screen
  /// that labels a dollar figure (digest, trends, per-session metrics) so they can't disagree.
  billing: BillingConfig;
  /// `[budgets]` from config.toml; Settings edits it, notification copy
  /// elsewhere reads it to say which ceiling fired.
  budgets: BudgetsConfig;
  /// `[session_discovery]` from config.toml; here, not panel-local, so the
  /// effective value and the control's value are one thing.
  sessionDiscovery: SessionDiscoveryConfig;
  /// `[terminals]` from config.toml. See `sessionDiscovery`.
  terminals: TerminalsConfig;
  /// Keyboard chord overrides, action id → chord; an id missing here uses the
  /// default in `lib/keybindings.ts`. In the domain store because it's config
  /// synced from `[shortcuts]`, not presentation state.
  shortcuts: ShortcutOverrides;
  notificationPermission: NotificationPermissionState;
  /// Runtime-only: terminal id → foreground process name in its shell (e.g.
  /// "vim"), or null for a bare shell. Populated by
  /// `terminal_active_process_updated`. Separate from SupportingTerminal.label
  /// so OSC-title updates and the DB-stored label don't compete for the same field.
  terminalActiveProcesses: Record<number, string | null>;
  /// Runtime-only: session id → the live progress/spinner line the AI tool is
  /// rendering, or absent when not mid-turn. Populated by
  /// `session_progress_updated`. Never persisted; cleared when active ends.
  progressBySession: Record<number, string>;
  /// Runtime-only: session id → what the tool's own JSONL says it's doing
  /// (running a tool, thinking, waiting), or absent.
  ///
  /// Distinct from `progressBySession` (scraped off the terminal, only exists
  /// mid-spinner): this is parsed from the tool's record, so it survives the
  /// spinner stopping — the case that matters, since a *stopped* session is
  /// the one whose reason the user wants. Ephemeral for the same reason: describes a running process.
  activityBySession: Record<number, SessionActivity>;
  /// Runtime-only: session id → context size; dropped when the session ends.
  contextBySession: Record<number, SessionContext>;
  /// Runtime-only: session id → epoch ms the session entered its current
  /// status. Stamped by `updateSessionStatus` on every change; never
  /// persisted. Read to render "time in current state".
  ///
  /// Outlives the session's *end*; cleared only on removal.
  /// `reconcileSessions` compares it against a scan's start time to tell a
  /// status event that raced the scan from one the scan superseded — clearing
  /// it on `ended` would let an in-flight scan revive the session as active.
  stateEnteredAt: Record<number, number>;
  /// Runtime-only: session id → ms spent in each status, summed since app
  /// start. Derived from `stateEnteredAt` by `updateSessionStatus` — measures
  /// this app run, not the session's whole life, and the UI labels it that
  /// way. Outlives the session's end (detail panel shows the working/waiting
  /// split for a finished session); cleared with the session.
  stateDurations: Record<number, StateDurations>;
  /// Runtime-only: session id → present when the session finished a turn unobserved. Answers
  /// what the activity line can't — which quiet session is quiet because it's *done* — and
  /// clears on engagement, marking a discrete event, not a status.
  ///
  /// A backend-unknown flag has no business on that row. Ephemeral, not persisted.
  unreadSessions: Record<number, true>;
  /// Runtime-only: session id → epoch ms its transcript last moved, present
  /// while the monitor has it marked stuck (Active, transcript silent past
  /// `stuck_after_mins`). Describes a running process; never persisted.
  stuckSince: Record<number, number>;

  setProjects: (projects: Project[]) => void;
  setSessions: (sessions: Session[]) => void;
  /** `scanStartedAt` is `Date.now()` from just before the scan was issued — it
   *  is what decides whether a status already in the store is newer than the
   *  scan or older than it. */
  reconcileSessions: (sessions: Session[], scanStartedAt: number) => void;
  upsertSession: (session: Session) => void;
  /** `pendingApproval` is kept only with `'waiting'`; any other status clears it. */
  updateSessionStatus: (
    sessionId: number,
    status: Session['status'],
    pendingApproval?: string | null,
  ) => void;
  setSessionStuck: (sessionId: number, since: number | null) => void;
  /** Merge the hydration read; an event that raced it wins. */
  hydrateStuck: (stuck: Record<number, number>) => void;
  /** Called by the UI store, which owns the answer to "was anything showing it?". */
  markSessionUnread: (sessionId: number) => void;
  clearSessionUnread: (sessionId: number) => void;
  updateSessionTitle: (sessionId: number, title: string | null) => void;
  updateSessionTags: (sessionId: number, tags: string[]) => void;
  updateSessionProgress: (sessionId: number, progress: string | null) => void;
  updateSessionActivity: (sessionId: number, activity: SessionActivity) => void;
  /** Replace the whole map — the hydration read that the event stream then keeps current. */
  setSessionActivity: (activity: Record<number, SessionActivity>) => void;
  updateSessionContext: (sessionId: number, context: SessionContext) => void;
  updateTerminalLabel: (id: number, label: string) => void;
  setSupportingTerminals: (terminals: SupportingTerminal[]) => void;
  openTab: (tabId: TabId) => void;
  closeTab: (tabId: TabId) => void;
  reorderTabs: (newOrder: TabId[]) => void;
  removeSessionTabs: (sessionId: number, terminalTabIds: TabId[], nextTabId: TabId | null) => void;
  setFavorites: (ids: number[]) => void;
  setFavoriteActions: (ids: ShortcutActionId[]) => void;
  /** Pin or unpin `id`; returns the resulting list for the caller to persist. */
  toggleFavoriteAction: (id: ShortcutActionId) => ShortcutActionId[];
  addFavoriteId: (id: number) => void;
  removeFavoriteId: (id: number) => void;
  setAppearance: (a: AppearanceConfig) => void;
  setNotifications: (n: NotificationsConfig) => void;
  setTranscripts: (t: TranscriptsConfig) => void;
  setSessionDiscovery: (d: SessionDiscoveryConfig) => void;
  setTerminals: (t: TerminalsConfig) => void;
  setDormancy: (d: DormancyConfig) => void;
  setUpdates: (u: UpdatesConfig) => void;
  setTerminalPermissions: (t: TerminalPermissionsConfig) => void;
  setBilling: (b: BillingConfig) => void;
  setBudgets: (b: BudgetsConfig) => void;
  setShortcuts: (s: ShortcutOverrides) => void;
  setNotificationPermission: (permission: NotificationPermissionState) => void;
  updateProjectAutoAccept: (id: number, enabled: boolean) => void;
  updateProjectTerminalTheme: (id: number, theme: string | null) => void;
  updateProjectTranscripts: (id: number, enabled: boolean | null) => void;
  updateProjectNotifications: (id: number, mode: NotificationMode | null) => void;
  removeProject: (id: number) => void;
  removeSession: (sessionId: number) => void;
  setTerminalActiveProcess: (id: number, name: string | null) => void;
}

/**
 * Visit every runtime map keyed by session id.
 *
 * One list rather than a `delete` per map at each removal site, so a fifth
 * map added later has nothing to keep in step — every path that drops
 * sessions goes through here.
 *
 * `terminalActiveProcesses` is deliberately absent: it's keyed by *terminal*
 * id and reconciled against the terminal list instead; session ids would
 * clear every entry it holds.
 */
function forEachSessionKeyedMap(
  s: DomainState,
  visit: (map: Record<number, unknown>) => void,
): void {
  visit(s.progressBySession);
  visit(s.activityBySession);
  visit(s.contextBySession);
  visit(s.stateEnteredAt);
  visit(s.stateDurations);
  visit(s.unreadSessions);
  visit(s.stuckSince);
}

/**
 * Drop map keys that are not in `live`.
 *
 * `removeSession`/`removeProject` clear these maps for the rows they take
 * out, but a wholesale list replacement (an age purge, a replace-mode import,
 * a reload after undo) shrinks the list without going through either.
 * Reconciling against the new list covers those paths without their having
 * to know the map set exists.
 */
function retainKeys(map: Record<number, unknown>, live: ReadonlySet<number>): void {
  // `Object.keys` snapshots, so deleting while iterating is safe. Keys come
  // back as strings even though every writer used a number.
  for (const key of Object.keys(map)) {
    const id = Number(key);
    if (!live.has(id)) delete map[id];
  }
}

export const useDomainStore = create<DomainState>()(
  immer((set, get) => ({
    projects: [],
    sessions: [],
    supportingTerminals: [],
    activeTabs: [],
    favoriteProjectIds: [],
    favoriteActionIds: [],
    appearance: DEFAULT_APPEARANCE,
    notifications: DEFAULT_NOTIFICATIONS,
    transcripts: DEFAULT_TRANSCRIPTS,
    dormancy: DEFAULT_DORMANCY,
    updates: DEFAULT_UPDATES,
    terminalPermissions: DEFAULT_TERMINAL_PERMISSIONS,
    billing: DEFAULT_BILLING,
    budgets: DEFAULT_BUDGETS,
    sessionDiscovery: DEFAULT_SESSION_DISCOVERY,
    terminals: DEFAULT_TERMINALS,
    shortcuts: {},
    notificationPermission: 'default',
    terminalActiveProcesses: {},
    progressBySession: {},
    activityBySession: {},
    contextBySession: {},
    stateEnteredAt: {},
    stateDurations: {},
    unreadSessions: {},
    stuckSince: {},

    // In place — `list_projects` is refetched on every `recent_projects_updated`
    // and drives three `Sidebar` memos. See `lib/listSync`.
    setProjects: (projects) =>
      set((s) => {
        syncListInPlace(s.projects, projects);
      }),

    // In place rather than `s.sessions = sessions`: a scan that changed nothing
    // must not hand every subscriber a new array identity. See `lib/listSync`.
    //
    // Diff outside the producer (against `get().sessions`, plain state, not
    // immer proxies) so the common no-op scan — same rows, same fields —
    // skips the producer entirely and pays only the O(n) shallow compare.
    setSessions: (sessions) => {
      const current = get().sessions;
      if (!listNeedsUpdate(current, sessions)) return;
      set((s) => {
        syncListInPlace(s.sessions, sessions);
        const live = new Set(sessions.map((x) => x.id));
        forEachSessionKeyedMap(s, (map) => retainKeys(map, live));
      });
    },

    // Replaces the session list from a fresh scan while preserving any live
    // `status` a `session_status_changed` event applied *after* the scan was
    // issued. Everything else comes from the scan; sessions absent from it are dropped.
    //
    // `scanStartedAt` makes this an ordering, not a blanket store preference
    // (which would re-apply a stale "active" forever if an exit event was
    // missed). `stateEnteredAt[id]` is stamped by `updateSessionStatus` on
    // every event-driven transition, so an entry at or after the scan's start
    // means the event genuinely raced the scan.
    reconcileSessions: (sessions, scanStartedAt) => {
      // Compute the reconciled array against plain store state — the
      // per-row status swap and diff never touch an immer proxy — so
      // an idempotent scan skips the producer.
      const state = get();
      const liveById = new Map(state.sessions.map((x) => [x.id, x]));
      const reconciled = sessions.map((scanned) => {
        const live = liveById.get(scanned.id);
        const appliedAt = state.stateEnteredAt[scanned.id];
        const eventRacedTheScan = appliedAt !== undefined && appliedAt >= scanStartedAt;
        return live !== undefined && eventRacedTheScan
          ? { ...scanned, status: live.status, pending_approval: live.pending_approval }
          : scanned;
      });
      if (!listNeedsUpdate(state.sessions, reconciled)) return;
      set((s) => {
        // Applied in place: a rescan that changed nothing should cost
        // subscribers nothing. See `lib/listSync`.
        syncListInPlace(s.sessions, reconciled);
        const live = new Set(reconciled.map((x) => x.id));
        forEachSessionKeyedMap(s, (map) => retainKeys(map, live));
        for (const x of reconciled) {
          if (x.status === 'ended') delete s.contextBySession[x.id];
        }
      });
    },

    upsertSession: (session) =>
      set((s) => {
        if (session.status === 'ended') delete s.contextBySession[session.id];
        const idx = s.sessions.findIndex((x) => x.id === session.id);
        if (idx < 0) {
          s.sessions.push(session);
        } else if (!shallowEqualRecord(s.sessions[idx], session)) {
          // A re-emit carrying identical fields is a no-op, not a new array.
          s.sessions[idx] = session;
        }
      }),

    updateSessionStatus: (sessionId, status, pendingApproval = null) => {
      let known = false;
      // The status being left; carried on the event since handlers read the
      // post-mutation snapshot, where it's already gone.
      let previous: Session['status'] | undefined;
      set((s) => {
        const sess = s.sessions.find((x) => x.id === sessionId);
        // Can arrive for a session the scan hasn't delivered yet — the race
        // `reconcileSessions` exists to settle. The next scan carries the status anyway.
        if (!sess) return;
        known = true;
        previous = sess.status;
        const now = Date.now();
        // Bank the interval against the status being *left*, before the stamp
        // below is overwritten — turns transitions into "40m active, 12m waiting".
        s.stateDurations[sessionId] = addElapsedToState(
          s.stateDurations[sessionId],
          sess.status,
          s.stateEnteredAt[sessionId],
          now,
        );
        sess.status = status;
        sess.pending_approval = status === 'waiting' ? pendingApproval : null;
        // Stamp so cards can render "time in current state".
        s.stateEnteredAt[sessionId] = now;
        // Progress is only meaningful while active; drop it on any other
        // status so a stale spinner can't linger (backend also clears
        // explicitly on Waiting; this closes any event-ordering gap).
        if (status !== 'active') delete s.progressBySession[sessionId];
        if (status === 'ended') delete s.contextBySession[sessionId];
      });
      // Nothing downstream can act on a session the store doesn't have.
      if (!known) return;
      // Dormant-restore bookkeeping and selection rehoming hang off this
      // transition; emitted after `set` so the handler reads the post-mutation snapshot.
      emitDomainEvent({ type: 'session-status-changed', sessionId, status, previous });
    },

    setSessionStuck: (sessionId, since) =>
      set((s) => {
        if (since === null) delete s.stuckSince[sessionId];
        else s.stuckSince[sessionId] = since;
      }),

    hydrateStuck: (stuck) =>
      set((s) => {
        for (const [key, value] of Object.entries(stuck)) {
          if (s.stuckSince[Number(key)] === undefined) s.stuckSince[Number(key)] = value;
        }
      }),

    markSessionUnread: (sessionId) =>
      set((s) => {
        // Guarded so a re-mark keeps the same map identity — the sidebar
        // re-renders on this object; a no-op tick must cost nothing.
        if (s.unreadSessions[sessionId]) return;
        s.unreadSessions[sessionId] = true;
      }),

    clearSessionUnread: (sessionId) =>
      set((s) => {
        if (!s.unreadSessions[sessionId]) return;
        delete s.unreadSessions[sessionId];
      }),

    updateSessionTitle: (sessionId, title) =>
      set((s) => {
        const sess = s.sessions.find((x) => x.id === sessionId);
        if (sess) sess.title = title;
      }),

    // Stored in the row's own comma-joined form, not as a list, for the same
    // reason the column is a string: a fresh array identity per event would
    // mark the row changed on every scan.
    updateSessionTags: (sessionId, tags) =>
      set((s) => {
        const sess = s.sessions.find((x) => x.id === sessionId);
        if (sess) sess.tags = tags.length > 0 ? tags.join(',') : null;
      }),

    updateSessionProgress: (sessionId, progress) =>
      set((s) => {
        if (progress) {
          s.progressBySession[sessionId] = progress;
        } else {
          delete s.progressBySession[sessionId];
        }
      }),

    updateSessionActivity: (sessionId, activity) =>
      set((s) => {
        s.activityBySession[sessionId] = activity;
      }),

    // Merges rather than replaces: a `session_activity_changed` event that
    // raced this hydration wins, because it carries information the monitor
    // snapshot cannot — the current activity, not the one at snapshot time.
    // Populating only sessions the store doesn't already have an entry for.
    setSessionActivity: (activity) =>
      set((s) => {
        for (const [key, value] of Object.entries(activity)) {
          if (s.activityBySession[Number(key)] === undefined) {
            s.activityBySession[Number(key)] = value;
          }
        }
      }),

    updateSessionContext: (sessionId, context) =>
      set((s) => {
        s.contextBySession[sessionId] = context;
      }),

    updateTerminalLabel: (id, label) =>
      set((s) => {
        const term = s.supportingTerminals.find((t) => t.id === id);
        if (term) term.label = label;
      }),

    // In place, like `setSessions`: refetched alongside the session scan, feeds `Sidebar`'s terminal grouping memo.
    setSupportingTerminals: (terminals) =>
      set((s) => {
        syncListInPlace(s.supportingTerminals, terminals);
        // Every caller passes the whole list, so a terminal missing from it
        // is gone — and so is its recorded foreground-process name.
        retainKeys(s.terminalActiveProcesses, new Set(terminals.map((t) => t.id)));
      }),

    openTab: (tabId) => {
      set((s) => {
        if (!s.activeTabs.includes(tabId)) {
          s.activeTabs.push(tabId);
        }
      });
      emitDomainEvent({ type: 'tab-opened', tabId });
    },

    closeTab: (tabId) => {
      set((s) => {
        s.activeTabs = s.activeTabs.filter((id) => id !== tabId);
      });
      emitDomainEvent({
        type: 'tabs-closed',
        removed: [tabId],
        focus: 'keep-unless-closed',
      });
    },

    // `newOrder` is the reordered *visible* subsequence (TabBar's `tabs` prop
    // narrows to one project when the sidebar is filtered) — never the whole
    // list. Splicing it in wholesale would silently drop every hidden tab, so
    // this maps it back onto activeTabs slot-by-slot, leaving ids outside
    // `newOrder` exactly where they were. Refuses anything that isn't a
    // reordering of a subset of activeTabs (unknown id, or a duplicate) by
    // leaving state untouched. Doesn't touch activeTabId/selection: purely
    // visual.
    reorderTabs: (newOrder) =>
      set((s) => {
        const visible = new Set(newOrder);
        if (visible.size !== newOrder.length) return;
        if (!newOrder.every((id) => s.activeTabs.includes(id))) return;
        let i = 0;
        s.activeTabs = s.activeTabs.map((id) => (visible.has(id) ? newOrder[i++] : id));
      }),

    removeSessionTabs: (sessionId, terminalTabIds, nextTabId) => {
      const removed = [sessionId, ...terminalTabIds];
      const toRemove = new Set<number>(removed);
      set((s) => {
        s.activeTabs = s.activeTabs.filter((id) => !toRemove.has(id));
      });
      emitDomainEvent({
        type: 'tabs-closed',
        removed,
        // Focus moves regardless of where it was: the caller already picked the
        // most-recently-opened *live* tab to land on.
        focus: { prefer: nextTabId },
      });
    },

    setFavorites: (ids) =>
      set((s) => {
        s.favoriteProjectIds = ids;
      }),

    setFavoriteActions: (ids) =>
      set((s) => {
        s.favoriteActionIds = ids;
      }),

    // Returns the new list rather than leaving the caller to re-read the
    // store: the write to disk must send exactly what this set, not whatever
    // a later render happened to observe.
    toggleFavoriteAction: (id) => {
      const current = get().favoriteActionIds;
      const next = current.includes(id)
        ? current.filter((other) => other !== id)
        : [...current, id];
      set((s) => {
        s.favoriteActionIds = next;
      });
      return next;
    },

    addFavoriteId: (id) =>
      set((s) => {
        if (!s.favoriteProjectIds.includes(id)) {
          s.favoriteProjectIds.push(id);
        }
      }),

    removeFavoriteId: (id) =>
      set((s) => {
        s.favoriteProjectIds = s.favoriteProjectIds.filter((fid) => fid !== id);
      }),

    setAppearance: (a) =>
      set((s) => {
        s.appearance = a;
      }),

    setTranscripts: (t) =>
      set((s) => {
        s.transcripts = t;
      }),

    setSessionDiscovery: (d) =>
      set((s) => {
        s.sessionDiscovery = d;
      }),

    setTerminals: (t) =>
      set((s) => {
        s.terminals = t;
      }),

    setDormancy: (d) =>
      set((s) => {
        s.dormancy = d;
      }),

    setUpdates: (u) =>
      set((s) => {
        s.updates = u;
      }),

    setTerminalPermissions: (t) =>
      set((s) => {
        s.terminalPermissions = t;
      }),

    setBilling: (b) =>
      set((s) => {
        s.billing = b;
      }),

    setBudgets: (b) =>
      set((s) => {
        s.budgets = b;
      }),

    setNotifications: (n) =>
      set((s) => {
        s.notifications = n;
      }),

    setShortcuts: (shortcuts) =>
      set((s) => {
        s.shortcuts = shortcuts;
      }),

    setNotificationPermission: (permission) =>
      set((s) => {
        s.notificationPermission = permission;
      }),

    updateProjectAutoAccept: (id, enabled) =>
      set((s) => {
        const project = s.projects.find((p) => p.id === id);
        if (project) project.auto_accept = enabled;
      }),

    updateProjectTerminalTheme: (id, theme) =>
      set((s) => {
        const project = s.projects.find((p) => p.id === id);
        if (project) project.terminal_theme = theme;
      }),

    updateProjectTranscripts: (id, enabled) =>
      set((s) => {
        const project = s.projects.find((p) => p.id === id);
        if (project) project.transcripts_enabled = enabled;
      }),

    updateProjectNotifications: (id, mode) =>
      set((s) => {
        const project = s.projects.find((p) => p.id === id);
        if (project) project.notifications_mode = mode;
      }),

    // Drops a project and everything tied to it client-side: sessions, their
    // supporting terminals, open tabs, pending pty buffer chunks, and the
    // per-project last-active-tab memory. Backend delete_project handles PTY
    // teardown and DB cascade — without this mirror, sessions would linger in
    // the sidebar with their original status after their DB rows and PTYs are gone.
    removeProject: (id) => {
      const before = get();
      const sessionIds = new Set<number>(
        before.sessions.filter((sess) => sess.project_id === id).map((sess) => sess.id),
      );
      // Terminal ids are positive; a terminal's tab id is its negation. Both
      // needed: `terminalActiveProcesses` is keyed by id, every other per-terminal map by tab id.
      const terminalIds = new Set<number>(
        before.supportingTerminals.filter((t) => sessionIds.has(t.session_id)).map((t) => t.id),
      );
      const toRemoveTabs = new Set<number>([...sessionIds, ...[...terminalIds].map((t) => -t)]);

      set((s) => {
        s.projects = s.projects.filter((p) => p.id !== id);
        s.favoriteProjectIds = s.favoriteProjectIds.filter((fid) => fid !== id);
        s.sessions = s.sessions.filter((sess) => !sessionIds.has(sess.id));
        s.supportingTerminals = s.supportingTerminals.filter((t) => !sessionIds.has(t.session_id));
        s.activeTabs = s.activeTabs.filter((tabId) => !toRemoveTabs.has(tabId));
        forEachSessionKeyedMap(s, (map) => {
          for (const sid of sessionIds) delete map[sid];
        });
        for (const tid of terminalIds) delete s.terminalActiveProcesses[tid];
      });
      for (const tabId of toRemoveTabs) deletePtyBuffer(tabId);

      emitDomainEvent({
        type: 'tabs-closed',
        removed: [...toRemoveTabs],
        focus: 'keep-unless-closed',
      });
      emitDomainEvent({
        type: 'project-removed',
        projectId: id,
        sessionIds: [...sessionIds],
      });
    },

    // Drops a session everywhere it lives client-side: the sessions array,
    // its supporting terminals, open tabs, and pending pty buffer chunks.
    // Backend delete_session handles PTY teardown and DB rows.
    removeSession: (sessionId) => {
      const before = get();
      const terminalIds = new Set<number>(
        before.supportingTerminals.filter((t) => t.session_id === sessionId).map((t) => t.id),
      );
      const toRemoveTabs = new Set<number>([sessionId, ...[...terminalIds].map((t) => -t)]);

      set((s) => {
        s.sessions = s.sessions.filter((sess) => sess.id !== sessionId);
        s.supportingTerminals = s.supportingTerminals.filter((t) => t.session_id !== sessionId);
        s.activeTabs = s.activeTabs.filter((id) => !toRemoveTabs.has(id));
        forEachSessionKeyedMap(s, (map) => {
          delete map[sessionId];
        });
        for (const tid of terminalIds) delete s.terminalActiveProcesses[tid];
      });
      for (const id of toRemoveTabs) deletePtyBuffer(id);

      emitDomainEvent({
        type: 'tabs-closed',
        removed: [...toRemoveTabs],
        focus: 'keep-unless-closed',
      });
      emitDomainEvent({ type: 'session-removed', sessionId });
    },

    setTerminalActiveProcess: (id, name) =>
      set((s) => {
        if (s.terminalActiveProcesses[id] === name) return;
        s.terminalActiveProcesses[id] = name;
      }),
  })),
);
