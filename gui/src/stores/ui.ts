import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';
import { TabId, Selection, InAppNotification, InAppNotificationKind } from '../types';
import type { DigestView } from '../lib/digest';
import type { ShortcutActionId } from '../lib/keybindings';
import { readRecentActions, withRecentAction, writeRecentActions } from '../lib/recentActions';
import { readOpenOnLaunch, writeOpenOnLaunch } from '../lib/attentionInbox';
import { isStickyKind } from '../lib/notifications';
import {
  deriveSelectedProjectId,
  deriveSelectionAfterSessionExit,
  getProjectForTab,
} from '../lib/selection';
import {
  SplitDirection,
  SplitPane,
  addPane,
  adjacentPaneTab,
  isTabOnScreen,
  prunePanes,
  replacePaneTab,
} from '../lib/splitPanes';
// Depends on the domain store one-way: domain actions announce what happened
// via `domainEvents`; the handler below decides what it means for focus and
// selection. See `stores/domainEvents.ts`.
import {
  clearPromptQueue,
  dequeuePrompt,
  enqueuePrompt,
  removeQueuedPrompt,
  requeuePrompt,
  type PromptQueues,
} from '../lib/promptQueue';
import { useDomainStore } from './domain';
import { DomainEvent, subscribeToDomainEvents } from './domainEvents';

/**
 * UI store: ephemeral, frontend-only state — selection, focused tab,
 * per-project tab memory, and the notification banner queue. Not persisted.
 *
 * Sole owner of `activeTabId` and `selection`; every write goes through an
 * action here, including ones triggered by domain mutations (arriving as
 * `DomainEvent`s and handled in one place at the bottom of this file).
 */
/**
 * A delete that is still reversible. `token` is what `undo_delete` takes;
 * `expiresAt` is an epoch-ms deadline, so the banner's countdown survives a
 * re-render without a ticking counter in the store.
 */
export interface PendingUndo {
  token: number;
  /** What was deleted, e.g. `Project "shibaterm"`, as shown in the banner. */
  label: string;
  expiresAt: number;
}

/** A live session whose close is waiting on the user's confirmation. */
export interface PendingCloseConfirm {
  /**
   * Every session the confirm covers. A list, not one id, because bulk close
   * asks once for the whole selection — a dozen idle sessions used to mean a
   * dozen dialogs.
   */
  sessionIds: number[];
  /** What is about to be killed, e.g. `Claude Code — shibaterm`, or `3 sessions`. */
  label: string;
  /** What the dialog says is closing; absent means a session. */
  noun?: 'session' | 'terminal';
}

export interface UiState {
  activeTabId: TabId | null;
  /**
   * Session tabs closed recently, newest first, capped at ten.
   *
   * Session ids only: a helper shell is reopened from its session, and an id
   * whose session has been deleted is pruned — see the `session-removed` and
   * `project-removed` handlers.
   */
  recentlyClosed: TabId[];
  // Per-project memory of the last tab visited, so switching projects
  // restores it instead of falling back to "last visible tab".
  lastActiveTabByProject: Record<number, TabId>;
  selection: Selection;
  inAppNotifications: InAppNotification[];
  missionControlActive: boolean;
  // Attention inbox overlay: every waiting session across every project,
  // oldest wait first. Same overlay pattern as Mission Control, and mutually
  // exclusive with it in `App.tsx` — see `lib/attentionInbox.ts`.
  attentionInboxActive: boolean;
  // Whether the inbox, not Mission Control, is what an empty selection shows
  // at launch. Loaded from `localStorage` at store creation, not read live on
  // every render, so App's `showMissionControl`/`showAttentionInbox` stay
  // plain booleans.
  attentionInboxOpenOnLaunch: boolean;
  // Overview overlay. Renders over the terminal area without changing
  // activeTabId/selection, so closing it returns the user to exactly the tab
  // they were on. Clicking a block is the only path that switches tabs.
  overviewActive: boolean;
  // Digest overlay: a report about past work, so like Overview it must not
  // disturb focus/selection. The date range is component state, not store
  // state — persisting it would make "This week" mean whichever week the app
  // last opened in.
  digestActive: boolean;
  // Which digest view opens. Held here, not in the overlay, because entry
  // points (chord, palette row) need to be able to say which half they mean.
  digestView: DigestView;
  /**
   * The fan-out group whose comparison is on screen, or null.
   *
   * In the store, not App state: both openers (a session's detail panel, and
   * the palette) sit elsewhere in the tree. Same reason `transcriptViewer`
   * lives here.
   */
  fanOutCompare: string | null;
  showFanOutCompare: (group: string | null) => void;
  /**
   * Query the command palette should open pre-filled with, or `null` for a
   * plain open. Same "opener elsewhere in the tree" reason as
   * `fanOutCompare`: a file row in the git panel seeds a `file:` search, the
   * palette itself lives in App.
   */
  paletteSeed: string | null;
  openPaletteWithQuery: (query: string) => void;
  clearPaletteSeed: () => void;
  // Tab whose in-terminal search bar is open, or null. Held here (not in
  // TerminalTab) since Cmd+F is a window-level chord with no other handle on
  // the focused pane. Keyed by tab id, not a boolean, so switching tabs
  // hides/reveals the bar with its own query intact.
  terminalSearchTabId: TabId | null;
  // Bumped on every Cmd+F so TerminalTab refocuses its search input even when
  // the bar is already open.
  terminalSearchSeq: number;
  // Tabs sharing the terminal area, in layout order, or `[]` for a single tab.
  // Never exactly one pane — see the invariant in `lib/splitPanes.ts`. This is
  // intent, not on-screen truth: `resolveSplitPanes` derives what renders
  // against the visible tab set, so a pane hidden by a project switch returns
  // when the user switches back.
  splitPanes: SplitPane[];
  // Axis for the whole group — a flat split, not a tree, so "split down"
  // while split sideways re-orients every pane rather than nesting.
  splitDirection: SplitDirection;
  // Pane the user asked to fill the terminal area alone, or `null`. Intent,
  // same as `splitPanes`: `effectiveZoom` (in `lib/splitPanes.ts`) is what
  // decides whether it still applies, so a stale id left behind by an
  // unrelated pane closing is just inert rather than a state to clear from
  // every path that could produce it.
  zoomedTabId: TabId | null;
  /**
   * Most-recently-dispatched shortcut actions, newest first, capped at
   * `RECENT_ACTIONS_LIMIT`. Mirrored to `localStorage` on each write —
   * unlike everything else here it survives a restart, because a
   * "recently used" list that empties on every launch answers nothing.
   */
  recentActionIds: ShortcutActionId[];
  // Send every keystroke to all visible panes (tmux `synchronize-panes`).
  // Not persisted, cleared by `unsplitPanes`: a mode that multiplies every
  // keystroke must never be silently armed from a previous session.
  broadcastInput: boolean;
  // Set while a split awaits a tab that doesn't exist yet (splitting with
  // nothing open spawns a shell one IPC round trip away). Without this,
  // `tab-opened` would route the new tab through plain focus, which
  // *replaces* the focused pane instead of adding one.
  pendingSplit: { anchorTabId: TabId; direction: SplitDirection } | null;
  // Session whose transcript is on screen, plus the phrase to highlight
  // (empty unless opened from a search hit) and the 1-based line to land on
  // (`null` unless a specific snippet was clicked). In the store, not App
  // state: openers (DetailPanel, command palette, search view) sit in
  // different subtrees.
  transcriptViewer: { sessionId: number; query: string; line: number | null } | null;
  // Restored sessions that are visible but not yet resumed (dormant). Visibility
  // and lazy-resume key off this set to decide when to actually resume a session.
  pendingRestoreResume: number[];
  // Why a dormant session's last resume attempt failed, keyed by session id.
  // Rendered in-pane (not as a banner) since the failing tab is what the user
  // just clicked. Presence also stops `useLazyRestoreResume` re-attempting on
  // every focus change, which would otherwise loop against a missing binary.
  restoreResumeFailures: Record<number, string>;
  // Dormant sessions reaped for idleness (vs. a restart), and how long each was idle. Subset
  // of `pendingRestoreResume`: the panel copy must distinguish them — "Resuming claude…" would
  // misrepresent a deliberate pause as a crash.
  reapedSessions: Record<number, number>;

  setActiveTab: (tabId: TabId | null) => void;
  /**
   * Focus `tabId`, moving the sidebar's project selection along if it lives
   * outside the currently selected project — otherwise the tab strip
   * (filtered by project) would strand it out of view. Shared by `stepTab`
   * and the Cmd/Ctrl+digit jump so the two can't drift onto different rules
   * for the same "make the target visible" guarantee.
   */
  focusTab: (tabId: TabId) => void;
  setSelection: (selection: Selection) => void;
  setMissionControlActive: (active: boolean) => void;
  toggleMissionControl: () => void;
  setAttentionInboxActive: (active: boolean) => void;
  toggleAttentionInbox: () => void;
  /** Also persists to `localStorage`. */
  setAttentionInboxOpenOnLaunch: (value: boolean) => void;
  openOverview: () => void;
  closeOverview: () => void;
  toggleOverview: () => void;
  closeDigest: () => void;
  /** Open on `view`, or close if that same view is already showing. */
  toggleDigest: (view?: DigestView) => void;
  setDigestView: (view: DigestView) => void;
  openTerminalSearch: () => void;
  closeTerminalSearch: () => void;
  openTranscriptViewer: (sessionId: number, query?: string, line?: number | null) => void;
  closeTranscriptViewer: () => void;
  splitPaneWithTab: (anchorTabId: TabId, tabId: TabId, direction: SplitDirection) => void;
  beginPendingSplit: (anchorTabId: TabId, direction: SplitDirection) => void;
  clearPendingSplit: () => void;
  unsplitPanes: () => void;
  /** Zoom the focused pane, or un-zoom if it already is. */
  toggleZoomPane: () => void;
  /** Record that `id` was dispatched, from a chord or from the Actions menu. */
  noteActionUsed: (id: ShortcutActionId) => void;
  toggleBroadcastInput: () => void;
  focusAdjacentPane: (delta: number) => void;
  /** Move `delta` places along the tab strip, wrapping. */
  stepTab: (delta: number) => void;
  /**
   * The most recently closed session tab, removed as it is returned.
   *
   * Pop rather than read: a reopen that fails (the session was deleted in the
   * meantime) must not leave the same id at the head of the stack, or the next
   * chord press retries a tab that can never come back.
   */
  popRecentlyClosed: () => TabId | undefined;
  setSplitPaneFlex: (flex: number[]) => void;
  // `Omit<InAppNotification, 'id'>`: the store assigns the id; frontend
  // banners may attach an action.
  /**
   * Show a notification. Returns the assigned id — callers reading back the
   * last entry broke once the cap started splicing from the front.
   */
  pushInAppNotification: (notification: Omit<InAppNotification, 'id' | 'at'>) => number;
  removeInAppNotification: (id: number) => void;
  /**
   * Every notification of this session, newest first — including ones the
   * banner queue (capped at 5, newest shown) dropped.
   * Separate from the queue: the queue answers "what's on screen", this
   * answers "what happened". Capped and in-memory — not persisted, since a
   * stale notification from a previous launch is a to-do the app can't honour.
   */
  notificationHistory: InAppNotification[];
  /** Ids the user has seen in the centre, for the unread count. */
  notificationsSeenAt: number;
  markNotificationsSeen: () => void;
  clearNotificationHistory: () => void;
  /**
   * Notification kinds the user has silenced on the banner stack. Read by the
   * stack's filter; `notificationHistory` still records every kind, so a muted
   * error is quiet, not lost. In-memory, like the rest of this store.
   */
  mutedNotificationKinds: InAppNotificationKind[];
  /** Silence, or unsilence, one kind on the banner stack. */
  toggleNotificationKindMuted: (kind: InAppNotificationKind) => void;
  /**
   * Whether the notification centre popover is open. In the store, not
   * StatusBar's own state, so the banner stack's "+N" chip can open it too.
   */
  notificationCentreOpen: boolean;
  setNotificationCentreOpen: (open: boolean) => void;
  toggleNotificationCentre: () => void;
  /**
   * The delete currently offering an undo, or null. Only one at a time — a
   * second delete supersedes the first (its window just runs out
   * backend-side); the second delete is the one the user is looking at.
   */
  pendingUndo: PendingUndo | null;
  showUndo: (undo: PendingUndo) => void;
  clearUndo: (token: number) => void;
  /**
   * The live session whose close is waiting on the user, or null. Killing
   * child processes isn't deferrable, so this gets a confirm instead of the
   * undo banner above. See `lib/confirmCloseSession.ts`, which owns the
   * promise the dialog answers — only what it *renders* lives here.
   */
  pendingCloseConfirm: PendingCloseConfirm | null;
  showCloseConfirm: (confirm: PendingCloseConfirm) => void;
  hideCloseConfirm: () => void;
  /**
   * Sessions ticked for a bulk action, in the order they were ticked.
   *
   * Separate from `selection`, which is what the detail panel is showing: one
   * is "what am I looking at", the other "what am I about to act on", and
   * collapsing them would make every sidebar click change the pending action.
   *
   * Not persisted: a selection surviving a restart is a batch nobody meant to
   * run, against sessions that may not exist any more.
   */
  /**
   * The pane a file is being dragged over, or null.
   *
   * In the store rather than as a DOM attribute set from the drop listener:
   * the listener is webview-scoped and lives outside React, and the highlight
   * belongs to the pane that renders it. See `lib/terminalDrop.ts`.
   */
  dropTargetTabId: TabId | null;
  setDropTargetTab: (tabId: TabId | null) => void;
  bulkSelection: number[];
  toggleBulkSelection: (sessionId: number) => void;
  setBulkSelection: (sessionIds: number[]) => void;
  clearBulkSelection: () => void;
  /**
   * Hide sidebar rows whose transcript file is gone (`Session.transcript_missing`).
   * Not persisted, same reason as `bulkSelection`: a stale filter hiding a row
   * silently is worse than one the user re-applies each launch.
   */
  hideTranscriptMissing: boolean;
  toggleHideTranscriptMissing: () => void;
  setPendingRestoreResume: (ids: number[]) => void;
  clearPendingRestoreResume: (id: number) => void;
  /** Park a reaped session's tab dormant. Idempotent. */
  markSessionReaped: (id: number, idleMins: number) => void;
  /**
   * Per session, prompts waiting to be typed as each turn ends.
   *
   * Not persisted: a queue is a plan in the user's head, and one surviving a
   * restart would deliver yesterday's step into whatever the session became.
   * Dropped with the session, like `reapedSessions`. See `lib/promptQueue.ts`.
   */
  promptQueues: PromptQueues;
  /** Returns the reason it was refused, or `null`. */
  enqueuePrompt: (sessionId: number, text: string) => string | null;
  /** Take the next prompt, already removed from the queue. */
  takeNextPrompt: (sessionId: number) => string | null;
  /** Put a taken prompt back at the front — its write never reached a process. */
  requeuePrompt: (sessionId: number, prompt: string) => void;
  /**
   * Per session, how many deliveries have failed and been requeued.
   *
   * The requeue itself is invisible — a queue silently retrying against a
   * wedged PTY looks identical to one waiting patiently, and the queue exists
   * precisely for the unattended case. Counted, not listed: the prompt is
   * already back on screen; what isn't is that it didn't go through.
   */
  promptDeliveryFailures: Record<number, number>;
  clearPromptDeliveryFailures: (sessionId: number) => void;
  removeQueuedPrompt: (sessionId: number, index: number) => void;
  clearPromptQueue: (sessionId: number) => void;
  /**
   * The queue `clearPromptQueue` last emptied, per session, for one undo.
   *
   * One level, like the delete trash and for the same reason: a second clear
   * is the one the user is looking at. Dropped on the queue's next write, so
   * "undo" never restores a list the user has since rebuilt.
   */
  clearedPromptQueues: Record<number, string[]>;
  undoClearPromptQueue: (sessionId: number) => void;
  markRestoreResumeFailed: (id: number, reason: string) => void;
  clearRestoreResumeFailure: (id: number) => void;
}

// Monotonic for the process lifetime, not derived from the queue: deriving
// from the last element would restart at 1 whenever the queue drained, and
// consumers that remember an id across time (heartbeat watchdog,
// `resolveNotificationTarget`) would then match an unrelated later banner
// reusing the number.
let nextNotificationId = 1;

/** Banners the queue holds; the rest are dropped from the *queue*, not lost. */
const MAX_BANNER_QUEUE = 5;

/** A repeat-count suffix a collapsed banner's title carries, e.g. " ×3". */
const TITLE_COUNT_RE = / ×(\d+)$/;

/**
 * Notifications the centre remembers — far more than the banner queue, since
 * this answers "what happened" rather than "what's on screen". Bounded like
 * every buffer here; an unbounded session would accumulate forever.
 */
const MAX_NOTIFICATION_HISTORY = 100;

export const useUiStore = create<UiState>()(
  immer((set, get) => ({
    activeTabId: null,
    recentlyClosed: [],
    lastActiveTabByProject: {},
    selection: { kind: 'none' },
    inAppNotifications: [],
    missionControlActive: false,
    attentionInboxActive: false,
    attentionInboxOpenOnLaunch: readOpenOnLaunch(),
    overviewActive: false,
    digestActive: false,
    digestView: 'summary',
    fanOutCompare: null,
    paletteSeed: null,
    terminalSearchTabId: null,
    terminalSearchSeq: 0,
    transcriptViewer: null,
    splitPanes: [],
    splitDirection: 'row',
    zoomedTabId: null,
    recentActionIds: readRecentActions(),
    broadcastInput: false,
    pendingSplit: null,
    pendingRestoreResume: [],
    restoreResumeFailures: {},
    reapedSessions: {},
    promptQueues: {},

    setActiveTab: (tabId) => {
      set((s) => {
        // Loads into the focused pane rather than tearing the split down —
        // the split is a workspace layout, not a property of its tabs.
        s.splitPanes = tabId === null ? [] : replacePaneTab(s.splitPanes, s.activeTabId, tabId);
        s.activeTabId = tabId;
      });
      if (tabId === null) return;
      // The only path that moves focus, so this is what "read" means.
      // Negative id is a terminal, which has no turns to finish.
      if (tabId > 0) useDomainStore.getState().clearSessionUnread(tabId);
      // Record against its owning project so a later project switch restores focus here.
      const { sessions, supportingTerminals } = useDomainStore.getState();
      const projectId = getProjectForTab(tabId, sessions, supportingTerminals);
      if (projectId === null) return;
      set((s) => {
        if (s.lastActiveTabByProject[projectId] === tabId) return;
        s.lastActiveTabByProject[projectId] = tabId;
      });
    },

    setSelection: (selection) =>
      set((s) => {
        s.selection = selection;
      }),

    setMissionControlActive: (active) =>
      set((s) => {
        s.missionControlActive = active;
      }),

    toggleMissionControl: () =>
      set((s) => {
        s.missionControlActive = !s.missionControlActive;
      }),

    setAttentionInboxActive: (active) =>
      set((s) => {
        s.attentionInboxActive = active;
      }),

    toggleAttentionInbox: () =>
      set((s) => {
        s.attentionInboxActive = !s.attentionInboxActive;
      }),

    setAttentionInboxOpenOnLaunch: (value) => {
      writeOpenOnLaunch(value);
      set((s) => {
        s.attentionInboxOpenOnLaunch = value;
      });
    },

    openOverview: () =>
      set((s) => {
        s.overviewActive = true;
      }),

    closeOverview: () =>
      set((s) => {
        s.overviewActive = false;
      }),

    toggleOverview: () =>
      set((s) => {
        s.overviewActive = !s.overviewActive;
      }),

    closeDigest: () =>
      set((s) => {
        s.digestActive = false;
      }),

    toggleDigest: (view = 'summary') =>
      set((s) => {
        // Switches view rather than closing when already open on a different view.
        if (s.digestActive && s.digestView !== view) {
          s.digestView = view;
          return;
        }
        s.digestActive = !s.digestActive;
        s.digestView = view;
      }),

    setDigestView: (view) =>
      set((s) => {
        s.digestView = view;
      }),

    showFanOutCompare: (group) =>
      set((s) => {
        s.fanOutCompare = group;
      }),

    openPaletteWithQuery: (query) =>
      set((s) => {
        s.paletteSeed = query;
      }),

    clearPaletteSeed: () =>
      set((s) => {
        s.paletteSeed = null;
      }),

    openTerminalSearch: () =>
      set((s) => {
        // Nothing to search with no tab or an overlay covering it — opening
        // would focus an input the user can't see.
        if (
          s.activeTabId === null ||
          s.overviewActive ||
          s.missionControlActive ||
          s.attentionInboxActive ||
          s.digestActive
        )
          return;
        s.terminalSearchTabId = s.activeTabId;
        s.terminalSearchSeq += 1;
      }),

    closeTerminalSearch: () =>
      set((s) => {
        s.terminalSearchTabId = null;
      }),

    // `query` seeds the viewer's own find bar so a palette hit lands on the
    // phrase the user searched for rather than at line 1 of a megabyte; `line`
    // (1-based) lands on the exact snippet that was clicked.
    openTranscriptViewer: (sessionId, query = '', line = null) =>
      set((s) => {
        s.transcriptViewer = { sessionId, query, line };
      }),

    closeTranscriptViewer: () =>
      set((s) => {
        s.transcriptViewer = null;
      }),

    // Puts `tabId` beside the pane holding `anchorTabId` and focuses it.
    // Anchor is passed in, not read from `activeTabId`, since opening a new
    // tab to split into may already have moved focus there.
    //
    // `addPane` declines at the cap; the tab still takes focus in the focused
    // pane rather than being stranded off-screen. Cap explained to the user in `useSplitPane`.
    splitPaneWithTab: (anchorTabId, tabId, direction) => {
      set((s) => {
        s.splitPanes = addPane(s.splitPanes, anchorTabId, tabId);
        s.splitDirection = direction;
        // A fresh pane must be seen, not hidden behind whatever was zoomed.
        s.zoomedTabId = null;
      });
      get().setActiveTab(tabId);
    },

    beginPendingSplit: (anchorTabId, direction) =>
      set((s) => {
        s.pendingSplit = { anchorTabId, direction };
      }),

    clearPendingSplit: () =>
      set((s) => {
        s.pendingSplit = null;
      }),

    // Collapses to the focused pane; other tabs stay open in the strip —
    // hides a layout, doesn't close anything.
    unsplitPanes: () =>
      set((s) => {
        s.splitPanes = [];
        // Broadcast means nothing with one pane; leaving it armed would silently start the next split synchronized.
        s.broadcastInput = false;
        s.zoomedTabId = null;
      }),

    // Zooms the focused pane to fill the terminal area without discarding the
    // split — `unsplitPanes` is the destructive one. Toggling zooms whichever
    // pane has focus, replacing any previous zoom, since a chord fired while
    // looking at pane B means "zoom B", not "restore A".
    toggleZoomPane: () =>
      set((s) => {
        s.zoomedTabId = s.zoomedTabId === s.activeTabId ? null : s.activeTabId;
      }),

    noteActionUsed: (id) =>
      set((s) => {
        const next = withRecentAction(s.recentActionIds, id);
        writeRecentActions(next);
        s.recentActionIds = next;
      }),

    toggleBroadcastInput: () =>
      set((s) => {
        s.broadcastInput = !s.broadcastInput;
      }),

    focusAdjacentPane: (delta) => {
      const next = adjacentPaneTab(get().splitPanes, get().activeTabId, delta);
      if (next !== null) get().setActiveTab(next);
    },

    focusTab: (tabId) => {
      const { sessions, supportingTerminals } = useDomainStore.getState();
      const nextProjectId = getProjectForTab(tabId, sessions, supportingTerminals);
      const currentSelectedProjectId = deriveSelectedProjectId(
        get().selection,
        sessions,
        supportingTerminals,
      );
      if (nextProjectId !== null && nextProjectId !== currentSelectedProjectId) {
        set((s) => {
          s.selection = { kind: 'project', id: nextProjectId };
        });
      }
      get().setActiveTab(tabId);
    },

    // Reads `activeTabs`, not the pane layout, so stepping reaches a tab
    // hidden behind a split too. With nothing focused it starts at the
    // strip's first entry, doubling as a way into the tabs from empty selection.
    // Newest first, capped. Session tabs only: a helper shell is reopened from
    // its session, and a closed tab's id is only meaningful while its session
    // still exists (pruned by the removal handlers below).
    popRecentlyClosed: () => {
      let popped: TabId | undefined;
      set((s) => {
        popped = s.recentlyClosed.shift();
      });
      return popped;
    },

    stepTab: (delta) => {
      const tabs = useDomainStore.getState().activeTabs;
      if (tabs.length === 0) return;
      const active = get().activeTabId;
      const current = active === null ? -1 : tabs.indexOf(active);
      // From nothing, lands on an end of the strip — forwards on first, backwards on last.
      const next =
        current === -1
          ? delta > 0
            ? 0
            : tabs.length - 1
          : (current + delta + tabs.length) % tabs.length;
      get().focusTab(tabs[next]);
    },

    setSplitPaneFlex: (flex) =>
      set((s) => {
        // A drag in flight when the group changes under it (a pane's tab closed,
        // say) would otherwise write sizes onto the wrong panes.
        if (flex.length !== s.splitPanes.length) return;
        s.splitPanes.forEach((pane, i) => {
          pane.flex = flex[i];
        });
      }),

    pushInAppNotification: (notification) => {
      let id = -1;
      set((s) => {
        // Collapse a repeat of a still-visible, identical-looking banner into
        // a "×N" suffix on its title rather than queuing a second copy — a
        // flaky heartbeat firing the same error every beat used to fill the
        // 5-slot queue with one message. Keyed on kind/title/body only, not
        // session/pane: two banners reading the same are the same banner as
        // far as the queue is concerned. The count rides in the title text
        // itself rather than a new field, so nothing downstream needs to
        // know a repeat happened to render it.
        const dupe = s.inAppNotifications.find(
          (n) =>
            n.kind === notification.kind &&
            n.title.replace(TITLE_COUNT_RE, '') === notification.title &&
            n.body === notification.body,
        );
        if (dupe) {
          id = dupe.id;
          const count = Number(TITLE_COUNT_RE.exec(dupe.title)?.[1] ?? '1') + 1;
          dupe.title = `${dupe.title.replace(TITLE_COUNT_RE, '')} ×${count}`;
          dupe.at = Date.now();
          return;
        }
        id = nextNotificationId++;
        const entry: InAppNotification = { id, at: Date.now(), ...notification };
        s.inAppNotifications.push(entry);
        // Cap the queue; dropped banners are not lost — `notificationHistory`
        // below keeps them. Drop the oldest NON-sticky entry first, so a burst
        // of status pings can never evict the one banner the user has to act on
        // (an error or a budget crossing); a sticky banner goes only when every
        // entry is sticky. See `isStickyKind`.
        while (s.inAppNotifications.length > MAX_BANNER_QUEUE) {
          const dropAt = s.inAppNotifications.findIndex((n) => !isStickyKind(n.kind));
          s.inAppNotifications.splice(dropAt === -1 ? 0 : dropAt, 1);
        }
        // Newest first: centre reads top-down, unshift keeps render order == array order.
        s.notificationHistory.unshift(entry);
        if (s.notificationHistory.length > MAX_NOTIFICATION_HISTORY) {
          s.notificationHistory.length = MAX_NOTIFICATION_HISTORY;
        }
      });
      return id;
    },

    notificationHistory: [],
    notificationsSeenAt: 0,

    markNotificationsSeen: () =>
      set((s) => {
        // Stamped from the newest entry, not `Date.now()`: a notification
        // arriving the same millisecond the panel opens would otherwise be
        // marked read unseen.
        s.notificationsSeenAt = s.notificationHistory[0]?.at ?? s.notificationsSeenAt;
      }),

    clearNotificationHistory: () =>
      set((s) => {
        s.notificationHistory = [];
      }),

    mutedNotificationKinds: [],

    toggleNotificationKindMuted: (kind) =>
      set((s) => {
        const at = s.mutedNotificationKinds.indexOf(kind);
        if (at === -1) s.mutedNotificationKinds.push(kind);
        else s.mutedNotificationKinds.splice(at, 1);
      }),

    notificationCentreOpen: false,

    setNotificationCentreOpen: (open) =>
      set((s) => {
        // Guarded so an unchanged write doesn't notify every subscriber — the
        // banner stack calls this on every render path that opens the centre.
        if (s.notificationCentreOpen !== open) s.notificationCentreOpen = open;
      }),

    toggleNotificationCentre: () =>
      set((s) => {
        s.notificationCentreOpen = !s.notificationCentreOpen;
      }),

    removeInAppNotification: (id) =>
      set((s) => {
        s.inAppNotifications = s.inAppNotifications.filter(
          (notification) => notification.id !== id,
        );
      }),

    pendingUndo: null,

    showUndo: (undo) =>
      set((s) => {
        s.pendingUndo = undo;
      }),

    clearUndo: (token) =>
      set((s) => {
        // Token-matched so a late clear (the banner's own expiry timer firing
        // after a *newer* delete replaced it) can't dismiss the newer banner.
        if (s.pendingUndo?.token === token) s.pendingUndo = null;
      }),

    pendingCloseConfirm: null,

    showCloseConfirm: (confirm) =>
      set((s) => {
        s.pendingCloseConfirm = confirm;
      }),

    hideCloseConfirm: () =>
      set((s) => {
        s.pendingCloseConfirm = null;
      }),

    dropTargetTabId: null,

    setDropTargetTab: (tabId) =>
      set((s) => {
        // Guarded: `over` fires continuously during a drag, and an unchanged
        // write would notify every pane on every mouse move.
        if (s.dropTargetTabId !== tabId) s.dropTargetTabId = tabId;
      }),

    bulkSelection: [],

    toggleBulkSelection: (sessionId) =>
      set((s) => {
        const at = s.bulkSelection.indexOf(sessionId);
        if (at === -1) s.bulkSelection.push(sessionId);
        else s.bulkSelection.splice(at, 1);
      }),

    setBulkSelection: (sessionIds) =>
      set((s) => {
        s.bulkSelection = [...sessionIds];
      }),

    clearBulkSelection: () =>
      set((s) => {
        // Assigned only when non-empty: clearing an already-empty selection is
        // the common case (every close, every escape) and must not touch the
        // store root, which would notify every subscriber.
        if (s.bulkSelection.length > 0) s.bulkSelection = [];
      }),

    hideTranscriptMissing: false,

    toggleHideTranscriptMissing: () =>
      set((s) => {
        s.hideTranscriptMissing = !s.hideTranscriptMissing;
      }),

    setPendingRestoreResume: (ids) =>
      set((s) => {
        s.pendingRestoreResume = ids;
      }),

    clearPendingRestoreResume: (id) =>
      set((s) => {
        // No-op when not held, so the common case (a never-dormant session's
        // status change) doesn't allocate a new array and re-render every subscriber.
        if (!s.pendingRestoreResume.includes(id)) return;
        // Safe inside the guard: `reapedSessions` only ever holds ids that
        // are also dormant, so one membership test covers both.
        delete s.reapedSessions[id];
        s.pendingRestoreResume = s.pendingRestoreResume.filter((x) => x !== id);
      }),

    enqueuePrompt: (sessionId, text) => {
      // Any write to the queue retires the undo: restoring a list the user has
      // since rebuilt would silently duplicate what they just typed.
      set((s) => {
        delete s.clearedPromptQueues[sessionId];
      });
      const { queues, error } = enqueuePrompt(get().promptQueues, sessionId, text);
      if (error === null) set((s) => void (s.promptQueues = queues));
      return error;
    },

    takeNextPrompt: (sessionId) => {
      const { queues, next } = dequeuePrompt(get().promptQueues, sessionId);
      // Written back regardless, so a caller can't deliver a prompt and
      // forget to remove it — which would resend it every turn after.
      if (next !== null) set((s) => void (s.promptQueues = queues));
      return next;
    },

    requeuePrompt: (sessionId, prompt) =>
      set((s) => {
        s.promptQueues = requeuePrompt(s.promptQueues, sessionId, prompt);
        s.promptDeliveryFailures[sessionId] = (s.promptDeliveryFailures[sessionId] ?? 0) + 1;
      }),

    promptDeliveryFailures: {},

    clearPromptDeliveryFailures: (sessionId) =>
      set((s) => {
        delete s.promptDeliveryFailures[sessionId];
      }),

    removeQueuedPrompt: (sessionId, index) =>
      set((s) => {
        s.promptQueues = removeQueuedPrompt(s.promptQueues, sessionId, index);
      }),

    clearPromptQueue: (sessionId) =>
      set((s) => {
        const cleared = s.promptQueues[sessionId] ?? [];
        s.promptQueues = clearPromptQueue(s.promptQueues, sessionId);
        // Nothing left to have failed to deliver.
        delete s.promptDeliveryFailures[sessionId];
        if (cleared.length > 0) s.clearedPromptQueues[sessionId] = [...cleared];
        else delete s.clearedPromptQueues[sessionId];
      }),

    clearedPromptQueues: {},

    undoClearPromptQueue: (sessionId) =>
      set((s) => {
        const cleared = s.clearedPromptQueues[sessionId];
        if (cleared === undefined) return;
        // Straight back, not merged: an append would put restored prompts
        // behind anything typed since, reversing the user's order.
        s.promptQueues = { ...s.promptQueues, [sessionId]: cleared };
        delete s.clearedPromptQueues[sessionId];
      }),

    markSessionReaped: (id, idleMins) =>
      set((s) => {
        // This write must precede the status write: `TerminalTab` shows the
        // dead-session overlay for `ended`-and-not-dormant tabs, so applying
        // status first flashes the wrong (dismissible) panel.
        if (!s.pendingRestoreResume.includes(id)) s.pendingRestoreResume.push(id);
        s.reapedSessions[id] = idleMins;
      }),

    markRestoreResumeFailed: (id, reason) =>
      set((s) => {
        s.restoreResumeFailures[id] = reason;
      }),

    clearRestoreResumeFailure: (id) =>
      set((s) => {
        // Same no-op guard as clearPendingRestoreResume — called on every
        // resume attempt and live-status transition, so "nothing recorded" is the common case.
        if (s.restoreResumeFailures[id] === undefined) return;
        delete s.restoreResumeFailures[id];
      }),
  })),
);

/**
 * Resolve where focus should land after `removed` tabs left `activeTabs`.
 * Pure so the two `focus` policies can be read side by side; see the
 * `tabs-closed` doc in `stores/domainEvents.ts` for why they differ.
 */
function resolveFocusAfterClose(
  current: TabId | null,
  remaining: TabId[],
  removed: Set<TabId>,
  focus: 'keep-unless-closed' | { prefer: TabId | null },
): TabId | null {
  const lastRemaining = remaining[remaining.length - 1] ?? null;
  if (focus === 'keep-unless-closed') {
    return current !== null && !removed.has(current) ? current : lastRemaining;
  }
  const { prefer } = focus;
  return prefer !== null && !removed.has(prefer) ? prefer : lastRemaining;
}

/**
 * Every UI-store map keyed by session id, other than `promptQueues` (its own
 * helpers) and `pendingRestoreResume` (an array, not a map) — enumerated so
 * `session-removed` prunes all of them, mirroring `domain.ts`'s
 * `forEachSessionKeyedMap`. A map added here without an entry keeps that
 * session's data alive after deletion.
 */
function forEachSessionKeyedMap(s: UiState, visit: (map: Record<number, unknown>) => void): void {
  visit(s.restoreResumeFailures);
  visit(s.reapedSessions);
  visit(s.promptDeliveryFailures);
  visit(s.clearedPromptQueues);
}

/**
 * Forget every UI record keyed by these sessions.
 *
 * One helper because a project delete removes N sessions at once and a session
 * delete removes one: two lists of what to prune is how the project path ended
 * up pruning none of them. A leftover queue or dormant flag is not inert —
 * undo-delete restores the same ids, and the restored session inherits it.
 */
function forgetSessions(s: UiState, ids: ReadonlySet<number>): void {
  for (const id of ids) {
    s.promptQueues = clearPromptQueue(s.promptQueues, id);
    forEachSessionKeyedMap(s, (map) => {
      delete map[id];
    });
  }
  s.pendingRestoreResume = s.pendingRestoreResume.filter((id) => !ids.has(id));
  if (s.bulkSelection.some((id) => ids.has(id))) {
    s.bulkSelection = s.bulkSelection.filter((id) => !ids.has(id));
  }
}

/**
 * The single place a domain mutation is allowed to move focus or selection.
 *
 * Runs synchronously after the mutation, so `useDomainStore.getState()` is
 * the post-mutation snapshot — handlers derive from live data, not event payloads.
 */
function handleDomainEvent(event: DomainEvent): void {
  switch (event.type) {
    case 'tab-opened': {
      // A tab for a new pane joins the split; every other tab takes the
      // focused pane. Consumed here, not by the opener, so both paths
      // converge on one meaning of "new tab".
      const { pendingSplit } = useUiStore.getState();
      if (pendingSplit === null) {
        useUiStore.getState().setActiveTab(event.tabId);
        return;
      }
      useUiStore.getState().clearPendingSplit();
      useUiStore
        .getState()
        .splitPaneWithTab(pendingSplit.anchorTabId, event.tabId, pendingSplit.direction);
      return;
    }

    case 'tabs-closed': {
      const removed = new Set<TabId>(event.removed);
      // Reopen-closed-tab history, newest first and capped at ten. Recorded
      // here rather than in the domain store because a closed tab is a UI
      // fact: the session row survives, and so does the intent to get back.
      const closed = [...removed].filter((id) => id > 0).reverse();
      if (closed.length > 0) {
        useUiStore.setState((s) => {
          s.recentlyClosed = [...closed, ...s.recentlyClosed.filter((x) => !removed.has(x))].slice(
            0,
            10,
          );
        });
      }
      const next = resolveFocusAfterClose(
        useUiStore.getState().activeTabId,
        useDomainStore.getState().activeTabs,
        removed,
        event.focus,
      );
      // A closed tab has no terminal left to search; dropping the id also
      // keeps the bar from reappearing if the tab is reopened later.
      const { terminalSearchTabId, closeTerminalSearch } = useUiStore.getState();
      if (terminalSearchTabId !== null && removed.has(terminalSearchTabId)) closeTerminalSearch();
      // Prune before focus moves: setActiveTab loads a non-pane tab into the
      // focused slot, which would overwrite a surviving pane otherwise.
      useUiStore.setState((s) => {
        s.splitPanes = prunePanes(s.splitPanes, removed);
      });
      // A selection pointing at a closed terminal falls back to its owning
      // session, not the welcome screen — closing a helper shell is a step
      // inside a session, not a departure from it.
      const { selection } = useUiStore.getState();
      if (selection.kind === 'terminal' && removed.has(-selection.id)) {
        const owner = useDomainStore
          .getState()
          .supportingTerminals.find((t) => t.id === selection.id);
        useUiStore
          .getState()
          .setSelection(owner ? { kind: 'session', id: owner.session_id } : { kind: 'none' });
      }
      // Always through setActiveTab, even if `next` is unchanged, to refresh
      // the per-project memory map against surviving tabs.
      useUiStore.getState().setActiveTab(next);
      return;
    }

    case 'project-removed': {
      const sessionIds = new Set(event.sessionIds);
      useUiStore.setState((s) => {
        delete s.lastActiveTabByProject[event.projectId];
        const selectionIsGone =
          (s.selection.kind === 'project' && s.selection.id === event.projectId) ||
          (s.selection.kind === 'session' && sessionIds.has(s.selection.id));
        if (selectionIsGone) s.selection = { kind: 'none' };
        // The session is gone, so its closed-tab entry can never be reopened.
        s.recentlyClosed = s.recentlyClosed.filter((id) => !sessionIds.has(id));
        forgetSessions(s, sessionIds);
      });
      return;
    }

    case 'session-removed':
      useUiStore.setState((s) => {
        if (s.selection.kind === 'session' && s.selection.id === event.sessionId) {
          s.selection = { kind: 'none' };
        }
        // A queue outliving its session would deliver to whatever later
        // reuses the id — same hazard `pendingPrompt` avoids for a dead tab.
        s.recentlyClosed = s.recentlyClosed.filter((id) => id !== event.sessionId);
        forgetSessions(s, new Set([event.sessionId]));
      });
      return;

    case 'session-status-changed': {
      const { sessionId, status, previous } = event;
      // Unread marker: a turn ended while nothing showed the session. Decided
      // here, not in the domain store, since "was the user looking?" is focus's question.
      //
      // Only active → waiting: ended/crashed are covered by notify-on-finish,
      // and the dot is for a turn the user can pick back up.
      if (previous === 'active' && status === 'waiting') {
        const { activeTabId, splitPanes } = useUiStore.getState();
        if (!isTabOnScreen(sessionId, activeTabId, splitPanes)) {
          useDomainStore.getState().markSessionUnread(sessionId);
        }
      } else if (status === 'active') {
        // Engaged elsewhere — another window, or the sidebar's resume.
        useDomainStore.getState().clearSessionUnread(sessionId);
      }
      // A restored dormant session is "pending resume" only until something
      // makes it live. Clearing on any live transition stops a stale entry
      // from outliving the restore it belonged to.
      if (status === 'active' || status === 'waiting') {
        const ui = useUiStore.getState();
        ui.clearPendingRestoreResume(sessionId);
        // Moot now — the session is running.
        ui.clearRestoreResumeFailure(sessionId);
        return;
      }
      // If the just-ended session was selected, rehome it from the fresh domain snapshot.
      if (status !== 'ended' && status !== 'crashed') return;
      const { selection, reapedSessions } = useUiStore.getState();
      // A reaped session is `ended` but hasn't gone anywhere — still in the
      // sidebar, one click from `--resume`. Rehoming would move selection to
      // a project (picked from the last remaining tab), landing on a
      // different project's tabs when several are open.
      if (reapedSessions[sessionId] !== undefined) return;
      if (selection.kind !== 'session' || selection.id !== sessionId) return;
      const domain = useDomainStore.getState();
      const nextSelection = deriveSelectionAfterSessionExit(
        sessionId,
        domain.activeTabs,
        domain.sessions,
        domain.supportingTerminals,
      );
      useUiStore.setState((s) => {
        s.selection = nextSelection;
      });
    }
  }
}

// Importing this module wires the two stores together; every UI consumer
// (and `stores/domain.test.ts`) imports it, so the handler registers before
// any action fires. Never unsubscribed — module singletons live as long as the page.
subscribeToDomainEvents(handleDomainEvent);
