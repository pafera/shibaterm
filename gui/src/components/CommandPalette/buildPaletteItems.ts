import { invoke } from '@tauri-apps/api/core';
import {
  AppearanceConfig,
  ConversationHit,
  NotificationsConfig,
  Project,
  RecentProjectEntry,
  Session,
  Selection,
  SupportingTerminal,
  TabId,
  TranscriptSearchHit,
} from '../../types';
import { indexById } from '../../lib/byId';
import {
  conversationHitHint,
  conversationHitIcon,
  conversationHitLabel,
  transcriptHitHint,
  transcriptHitLabel,
} from '../../lib/transcripts';
import { effectiveChord, formatChord } from '../../lib/keybindings';
import type { ShortcutOverrides } from '../../lib/keybindings';
import { MENU_ACCELERATOR_LABELS } from '../../lib/shortcutReference';
import { SETTINGS_SECTIONS, type SettingsSectionId } from '../../lib/settingsSections';
import type { DigestView } from '../../lib/digest';
import type { SplitDirection } from '../../lib/splitPanes';
import { isLiveSessionStatus } from '../../lib/selection';
import { resumeSessionAndSelect } from '../../lib/sessions';
import { requestNotificationPermission } from '../../lib/notifications';
import { logRejection } from '../../lib/diagnosticLog';
import { toolDisplayName } from '../../lib/tool';
import { parentDirLabel } from '../../lib/paths';
import { PaletteItem } from './types';

// Snapshot of what palette item providers need from the store, as one record
// rather than 10 individual args, so the provider hook can change which slice
// it subscribes to without changing provider signatures.
export interface PaletteSnapshot {
  projects: Project[];
  sessions: Session[];
  supportingTerminals: SupportingTerminal[];
  activeTabs: TabId[];
  activeTabId: TabId | null;
  selection: Selection;
  favoriteProjectIds: number[];
  appearance: AppearanceConfig;
  notifications: NotificationsConfig;
  recentProjects: RecentProjectEntry[];
  /** Focused session if forkable, else `null`; resolved async by the provider hook, so `null` while in flight. */
  forkableSessionId: number | null;
  // Sessions whose stored transcript contains `transcriptQuery` (newest first), from backend `search_transcripts`.
  transcriptHits: TranscriptSearchHit[];
  conversationHits: ConversationHit[];
  /** Phrase those hits matched; passed to the viewer so it opens on the match. */
  transcriptQuery: string;
  missionControlActive: boolean;
  attentionInboxActive: boolean;
  overviewActive: boolean;
  digestActive: boolean;
  /** How many panes share the terminal area; 1 when nothing is split. */
  paneCount: number;
  /** The zoomed pane, if any — see `effectiveZoom` in `lib/splitPanes.ts`. */
  zoomedTabId: TabId | null;
  /** The focused tab's session, if it has one — a template can only be queued into a session. */
  activeSessionId: number | null;
  /** User's chord overrides, so accelerator hints reflect Settings → SHORTCUTS rebinds. */
  shortcuts: ShortcutOverrides;
}

// Bound action callbacks, kept separate from `useAppStore.getState()` so tests
// can pass spies and assert which side-effect each item triggers.
export interface PaletteCallbacks {
  setActiveTab: (tabId: TabId) => void;
  setSelection: (selection: Selection) => void;
  openTab: (tabId: TabId) => void;
  upsertSession: (session: Session) => void;
  setSupportingTerminals: (terminals: SupportingTerminal[]) => void;
  setAppearance: (a: AppearanceConfig) => void;
  setNotifications: (n: NotificationsConfig) => void;
  addFavoriteId: (id: number) => void;
  removeFavoriteId: (id: number) => void;
  spawnShell: (sessionId: number) => Promise<number>;
  closeTab: (tabId: TabId) => Promise<void>;
  /** `section` deep-links; omitted opens at the top. */
  onOpenSettings: (section?: SettingsSectionId) => void;
  onNewSession: () => void;
  onFanOut: () => void;
  onFork: (session: Session) => void;
  onShowTutorial: () => void;
  /** Start the spotlight tour over the live UI. */
  onStartTour: () => void;
  onSearchHistory: () => void;
  /** Opens history search with the "failed this week" chip already engaged. */
  onSearchFailedThisWeek: () => void;
  toggleMissionControl: () => void;
  toggleAttentionInbox: () => void;
  toggleOverview: () => void;
  toggleDigest: (view?: DigestView) => void;
  openTerminalSearch: () => void;
  /** Reopen the last closed session tab, resuming it when it has ended. */
  reopenClosedTab: () => Promise<void>;
  openTranscriptViewer: (sessionId: number, query?: string) => void;
  splitPane: (direction: SplitDirection) => void;
  unsplitPanes: () => void;
  toggleZoomPane: () => void;
  /** `'insert'` fills a template into the focused session's prompt queue; `'manage'` opens author-only. */
  onOpenPromptTemplates: (mode: 'insert' | 'manage') => void;
  /** Open the broadcast modal with nothing pre-selected. */
  onOpenBroadcast: () => void;
}

// Mirror of TabBar.labelFor's text — palette is text-only, so we drop the
// status dot and just emit the AI tool name (or terminal label).
function tabLabel(
  tabId: TabId,
  sessions: Session[],
  supportingTerminals: SupportingTerminal[],
  projects: Project[],
): { label: string; hint: string } {
  if (tabId > 0) {
    const session = indexById(sessions).get(tabId);
    if (!session) return { label: `Session ${tabId}`, hint: '' };
    const project = indexById(projects).get(session.project_id);
    const projName = project?.name ?? 'Unknown';
    return {
      label: `${projName} — ${toolDisplayName(session.tool)}${session.title ? ` · ${session.title}` : ''}`,
      hint: project ? project.path : '',
    };
  }
  const terminalId = -tabId;
  const terminal = indexById(supportingTerminals).get(terminalId);
  const session = terminal ? indexById(sessions).get(terminal.session_id) : null;
  const project = session ? indexById(projects).get(session.project_id) : null;
  return {
    label: `› ${terminal?.label ?? `terminal ${terminalId}`}`,
    hint: project?.path ?? '',
  };
}

export function buildPaletteItems(snap: PaletteSnapshot, cb: PaletteCallbacks): PaletteItem[] {
  const items: PaletteItem[] = [];
  const chordFor = (id: Parameters<typeof effectiveChord>[0]) =>
    formatChord(effectiveChord(id, snap.shortcuts));

  // ── Open Tabs ──────────────────────────────────────────────────────────
  // Uses activeTabs, not App.tsx's visibleTabs: the palette is a global
  // jumper and must not hide tabs filtered out by the current project selection.
  for (const tabId of snap.activeTabs) {
    const { label, hint } = tabLabel(tabId, snap.sessions, snap.supportingTerminals, snap.projects);
    items.push({
      id: `tab:${tabId}`,
      group: 'tab',
      label,
      hint,
      icon: tabId > 0 ? '●' : '›',
      keywords: hint ? [hint] : undefined,
      run: () => cb.setActiveTab(tabId),
    });
  }

  // ── Resume Session ─────────────────────────────────────────────────────
  // Sessions in the store but not a tab; skips ended/crashed (those live in
  // Recent Projects), mirroring Sidebar's activeSessions filter.
  const tabSessionIds = new Set<number>();
  for (const tabId of snap.activeTabs) {
    if (tabId > 0) tabSessionIds.add(tabId);
    else {
      const t = indexById(snap.supportingTerminals).get(-tabId);
      if (t) tabSessionIds.add(t.session_id);
    }
  }
  for (const session of snap.sessions) {
    if (tabSessionIds.has(session.id)) continue;
    if (!isLiveSessionStatus(session.status)) continue;
    const project = indexById(snap.projects).get(session.project_id);
    const projName = project?.name ?? 'Unknown';
    items.push({
      id: `session:${session.id}`,
      group: 'session',
      label: `${projName} — ${toolDisplayName(session.tool)}${session.title ? ` · ${session.title}` : ''}`,
      hint: project ? parentDirLabel(project.path) : '',
      icon: '↻',
      keywords: project ? [project.path, session.tool] : [session.tool],
      run: () =>
        resumeSessionAndSelect(session, {
          openTab: cb.openTab,
          setSelection: cb.setSelection,
          upsertSession: cb.upsertSession,
          setSupportingTerminals: cb.setSupportingTerminals,
        }),
    });
  }

  // Forking the focused session: one item, not one per session — only the
  // session the user is looking at, and only once the backend confirms it can fork.
  if (snap.forkableSessionId !== null) {
    const session = indexById(snap.sessions).get(snap.forkableSessionId);
    if (session) {
      const project = indexById(snap.projects).get(session.project_id);
      items.push({
        id: 'command:fork-session',
        group: 'command',
        label: 'Fork this session',
        hint: 'branch the conversation into a second session',
        icon: '⑂',
        keywords: ['branch', 'copy', 'duplicate', session.tool, project?.name ?? ''],
        run: async () => {
          const forked = await invoke<Session>('fork_session', {
            sessionId: session.id,
          }).catch(logRejection('fork_session'));
          if (forked) cb.onFork(forked);
        },
      });
    }
  }

  // ── Session Transcripts ────────────────────────────────────────────────
  // Backend search over stored session output; opens the transcript rather
  // than resuming, since many of these sessions are long over.
  for (const hit of snap.transcriptHits) {
    items.push({
      id: `transcript:${hit.session_id}`,
      group: 'transcript',
      label: transcriptHitLabel(hit),
      hint: transcriptHitHint(hit),
      icon: '❝',
      preMatched: true,
      run: () => cb.openTranscriptViewer(hit.session_id, snap.transcriptQuery),
    });
  }

  // ── Conversations ──────────────────────────────────────────────────────
  // From the structured record (prompts, replies, touched files) rather than
  // raw output; opens the same transcript viewer as Session Transcripts above.
  for (const hit of snap.conversationHits) {
    items.push({
      id: `conversation:${hit.session_id}:${hit.seq}`,
      group: 'conversation',
      label: conversationHitLabel(hit),
      hint: conversationHitHint(hit),
      icon: conversationHitIcon(hit),
      preMatched: true,
      run: () => cb.openTranscriptViewer(hit.session_id, snap.transcriptQuery),
    });
  }

  // ── Projects ───────────────────────────────────────────────────────────
  for (const project of snap.projects) {
    items.push({
      id: `project:${project.id}`,
      group: 'project',
      label: project.name,
      hint: parentDirLabel(project.path),
      icon: '▸',
      keywords: [project.path],
      run: () => cb.setSelection({ kind: 'project', id: project.id }),
    });
  }

  // ── Recent Projects ────────────────────────────────────────────────────
  // Resumes the project's latest session, matching RecentProjects.tsx's click behavior.
  for (const entry of snap.recentProjects) {
    const session = entry.latest_session;
    items.push({
      id: `recent:${entry.project.id}`,
      group: 'recent',
      label: `${entry.project.name} · ${toolDisplayName(session.tool)}`,
      hint: parentDirLabel(entry.project.path),
      icon: '⟲',
      keywords: [entry.project.path, session.tool],
      run: () =>
        resumeSessionAndSelect(session, {
          openTab: cb.openTab,
          setSelection: cb.setSelection,
          upsertSession: cb.upsertSession,
          setSupportingTerminals: cb.setSupportingTerminals,
        }),
    });
  }

  // ── Settings (toggles + shortcut to panel) ─────────────────────────────
  // Each toggle persists immediately via invoke() — the palette is outside
  // SettingsPanel's save-on-close flow and must not assume one will close.
  items.push({
    id: 'setting:copy_on_select',
    group: 'setting',
    label: `Toggle Copy on Select (${snap.appearance.copy_on_select ? 'on' : 'off'})`,
    hint: 'Auto-copy terminal selections to the clipboard',
    icon: '✓',
    keywords: ['selection', 'clipboard'],
    run: async () => {
      const next = { ...snap.appearance, copy_on_select: !snap.appearance.copy_on_select };
      cb.setAppearance(next);
      await invoke('save_appearance', { appearance: next }).catch(logRejection('save_appearance'));
    },
  });
  items.push({
    id: 'setting:normalize_on_copy',
    group: 'setting',
    label: `Toggle Normalize on Copy (${snap.appearance.normalize_on_copy ? 'on' : 'off'})`,
    hint: 'Clean up wrap and panel artifacts when copying',
    icon: '✓',
    keywords: ['clipboard', 'normalize'],
    run: async () => {
      const next = { ...snap.appearance, normalize_on_copy: !snap.appearance.normalize_on_copy };
      cb.setAppearance(next);
      await invoke('save_appearance', { appearance: next }).catch(logRejection('save_appearance'));
    },
  });
  items.push({
    id: 'setting:notifications_enabled',
    group: 'setting',
    label: `Toggle Desktop Notifications (${snap.notifications.enabled ? 'on' : 'off'})`,
    hint: 'OS notifications for background sessions',
    icon: '🔔',
    keywords: ['notification', 'desktop', 'alerts'],
    run: async () => {
      const next = { ...snap.notifications, enabled: !snap.notifications.enabled };
      cb.setNotifications(next);
      await invoke('save_notifications', { notifications: next }).catch(
        logRejection('save_notifications'),
      );
      // Mirrors SettingsPanel: request OS permission on enable; result ignored
      // here since App.tsx's effect path owns the store setter.
      if (next.enabled) {
        await requestNotificationPermission().catch(
          logRejection('request_notification_permission'),
        );
      }
    },
  });
  items.push({
    id: 'setting:open',
    group: 'setting',
    label: 'Open Settings',
    hint: 'Full settings panel',
    icon: '⚙',
    shortcut: MENU_ACCELERATOR_LABELS.settings,
    keywords: ['preferences', 'config'],
    run: () => cb.onOpenSettings(),
  });

  // One row per section, so the palette can land where the user meant instead
  // of the top of a dozen-section scroll.
  for (const section of SETTINGS_SECTIONS) {
    items.push({
      id: `setting:section:${section.id}`,
      group: 'setting',
      label: `Settings → ${section.label}`,
      hint: `Open settings at ${section.label}`,
      icon: '⚙',
      keywords: ['preferences', 'config', section.id],
      run: () => cb.onOpenSettings(section.id),
    });
  }

  // ── Commands ───────────────────────────────────────────────────────────
  items.push({
    id: 'cmd:new-session',
    group: 'command',
    label: 'New Session',
    hint: 'Start a new AI session in a project directory',
    icon: '+',
    keywords: ['create', 'start'],
    run: () => cb.onNewSession(),
  });

  items.push({
    id: 'cmd:fan-out',
    group: 'command',
    label: 'Fan Out',
    hint: 'Run one prompt in several worktrees, on several tools, and compare the diffs',
    icon: '⋔',
    keywords: ['compare', 'parallel', 'race', 'worktree', 'multi'],
    run: () => cb.onFanOut(),
  });

  items.push({
    id: 'cmd:new-window',
    group: 'command',
    label: 'New Window',
    hint: 'Another window on the same sessions — starts empty, layout not saved',
    icon: '❐',
    shortcut: MENU_ACCELERATOR_LABELS.newWindow,
    keywords: ['window', 'monitor', 'screen', 'split'],
    run: async () => {
      await invoke('open_new_window');
    },
  });

  if (snap.selection.kind === 'session') {
    const sessionId = snap.selection.id;
    items.push({
      id: 'cmd:session-new-window',
      group: 'command',
      label: 'Open This Session in a New Window',
      hint: 'One process, two views — closing it anywhere closes it everywhere',
      icon: '❐',
      keywords: ['window', 'monitor', 'screen', 'detach', 'move'],
      run: async () => {
        await invoke('open_new_window', { sessionId });
      },
    });
  }

  items.push({
    id: 'cmd:rescan-external',
    group: 'command',
    label: 'Rescan External Sessions',
    hint: 'Look for AI-tool sessions started outside ShibaTerm — no restart required',
    icon: '⟳',
    keywords: ['discover', 'refresh', 'reload', 'scan', 'import', 'external'],
    run: async () => {
      await invoke('rescan_external_sessions').catch(logRejection('rescan_external_sessions'));
    },
  });

  items.push({
    id: 'cmd:search-history',
    group: 'command',
    label: 'Search History',
    hint: 'Every session ever recorded, with the matching lines',
    icon: '⌕',
    shortcut: chordFor('search_history'),
    keywords: ['find', 'transcript', 'conversation', 'grep', 'past', 'previous'],
    run: () => cb.onSearchHistory(),
  });

  items.push({
    id: 'cmd:search-failed-this-week',
    group: 'command',
    label: 'Failed Sessions This Week',
    hint: 'Sessions that crashed or ended with a non-zero exit code, last 7 days',
    icon: '⚠',
    keywords: ['failed', 'failure', 'crash', 'exit code', 'error', 'auto-accept'],
    run: () => cb.onSearchFailedThisWeek(),
  });

  items.push({
    id: 'cmd:tutorial',
    group: 'command',
    label: 'Show Tutorial',
    hint: 'The getting-started walkthrough, with your current shortcuts',
    icon: '◈',
    keywords: ['help', 'onboarding', 'guide', 'getting started', 'learn'],
    run: () => cb.onShowTutorial(),
  });

  items.push({
    id: 'cmd:tour',
    group: 'command',
    label: 'Take the Tour',
    hint: 'A three-step spotlight on the real sidebar, not a picture of it',
    icon: '◎',
    keywords: ['help', 'onboarding', 'guide', 'walkthrough', 'spotlight', 'show me'],
    run: () => cb.onStartTour(),
  });

  items.push({
    id: 'cmd:mission-control',
    group: 'command',
    label: `${snap.missionControlActive ? 'Hide' : 'Show'} Mission Control`,
    hint: 'Full-width live session overview',
    icon: '◱',
    shortcut: chordFor('toggle_mission_control'),
    keywords: ['cockpit', 'overview', 'live', 'dashboard'],
    run: () => cb.toggleMissionControl(),
  });

  items.push({
    id: 'cmd:attention-inbox',
    group: 'command',
    label: `${snap.attentionInboxActive ? 'Hide' : 'Show'} Attention Inbox`,
    hint: 'Every waiting session across every project, oldest wait first',
    icon: '◉',
    keywords: ['waiting', 'inbox', 'queue', 'cross-project', 'triage'],
    run: () => cb.toggleAttentionInbox(),
  });

  items.push({
    id: 'cmd:overview',
    group: 'command',
    label: `${snap.overviewActive ? 'Hide' : 'Show'} Tab Overview`,
    hint: 'Every open tab as a live grid',
    icon: '⊞',
    shortcut: chordFor('toggle_overview'),
    keywords: ['tabs', 'grid', 'expose', 'thumbnails'],
    run: () => cb.toggleOverview(),
  });

  items.push({
    id: 'cmd:reopen-closed-tab',
    group: 'command',
    label: 'Reopen closed tab',
    hint: 'Bring back the last session tab you closed, resuming it if it ended',
    icon: '↩',
    shortcut: chordFor('reopen_closed_tab'),
    keywords: ['undo', 'restore', 'back', 'closed', 'tab'],
    run: () => void cb.reopenClosedTab(),
  });

  items.push({
    id: 'cmd:digest',
    group: 'command',
    label: `${snap.digestActive ? 'Hide' : 'Show'} Digest`,
    hint: 'What shipped in a date range, what it cost, and what failed',
    icon: '▤',
    shortcut: chordFor('toggle_digest'),
    keywords: ['weekly', 'review', 'report', 'summary', 'cost', 'spend', 'commits', 'retro'],
    run: () => cb.toggleDigest('summary'),
  });

  items.push({
    id: 'cmd:trends',
    group: 'command',
    label: 'Show Trends',
    hint: 'Sessions per day, spend per project per week, tokens by model',
    icon: '📈',
    shortcut: chordFor('toggle_trends'),
    keywords: ['charts', 'graph', 'history', 'activity', 'usage', 'over time'],
    run: () => cb.toggleDigest('trends'),
  });

  if (snap.selection.kind === 'session') {
    const sessionId = snap.selection.id;
    items.push({
      id: 'cmd:spawn-shell',
      group: 'command',
      label: 'Spawn Shell for Current Session',
      hint: 'Open a supporting terminal for the selected session',
      icon: '›',
      shortcut: 't',
      keywords: ['terminal', 'shell'],
      run: async () => {
        await cb.spawnShell(sessionId);
      },
    });
  }

  // Only when there is a tab to search; makes the chord discoverable.
  if (snap.activeTabId !== null) {
    items.push({
      id: 'cmd:find-in-terminal',
      group: 'command',
      label: 'Find in Terminal',
      hint: "Search the focused tab's scrollback",
      icon: '⌕',
      shortcut: chordFor('find_in_terminal'),
      keywords: ['search', 'grep', 'scrollback', 'output'],
      run: () => cb.openTerminalSearch(),
    });
  }

  // Only with a tab to split — nothing to put in a pane otherwise.
  if (snap.activeTabId !== null) {
    items.push({
      id: 'cmd:split-right',
      group: 'command',
      label: 'Split Right',
      hint: 'Show another tab beside this one',
      icon: '▯',
      shortcut: chordFor('split_pane_right'),
      keywords: ['pane', 'vertical', 'side by side', 'columns'],
      run: () => cb.splitPane('row'),
    });
    items.push({
      id: 'cmd:split-down',
      group: 'command',
      label: 'Split Down',
      hint: 'Show another tab below this one',
      icon: '▤',
      shortcut: chordFor('split_pane_down'),
      keywords: ['pane', 'horizontal', 'stacked', 'rows'],
      run: () => cb.splitPane('column'),
    });
  }

  if (snap.paneCount > 1) {
    items.push({
      id: 'cmd:unsplit',
      group: 'command',
      label: 'Unsplit',
      hint: 'Collapse the split back to the focused pane',
      icon: '▣',
      shortcut: chordFor('unsplit_panes'),
      keywords: ['pane', 'merge', 'single', 'close split'],
      run: () => cb.unsplitPanes(),
    });
    items.push({
      id: 'cmd:zoom-pane',
      group: 'command',
      label: snap.zoomedTabId !== null ? 'Unzoom Pane' : 'Zoom Pane',
      hint:
        snap.zoomedTabId !== null
          ? 'Restore the split'
          : 'Fill the terminal area with the focused pane, without losing the split',
      icon: '⛶',
      shortcut: chordFor('zoom_pane'),
      keywords: ['pane', 'maximize', 'fullscreen', 'focus'],
      run: () => cb.toggleZoomPane(),
    });
  }

  // Only with a session to queue into — a template has nowhere to go otherwise.
  if (snap.activeSessionId !== null) {
    items.push({
      id: 'cmd:insert-prompt-template',
      group: 'command',
      label: 'Insert Prompt Template…',
      hint: "Fill a saved template and queue it into the focused session's turn",
      icon: '⑄',
      keywords: ['template', 'snippet', 'prompt', 'queue', 'placeholder'],
      run: () => cb.onOpenPromptTemplates('insert'),
    });
  }
  items.push({
    id: 'cmd:manage-prompt-templates',
    group: 'command',
    label: 'Manage Prompt Templates',
    hint: 'Author, edit, or delete saved prompt templates',
    icon: '⑄',
    keywords: ['template', 'snippet', 'prompt'],
    run: () => cb.onOpenPromptTemplates('manage'),
  });
  items.push({
    id: 'cmd:broadcast-prompt',
    group: 'command',
    label: 'Broadcast Prompt…',
    hint: 'Queue one prompt into several waiting sessions at once',
    icon: '⇶',
    keywords: ['broadcast', 'multiple', 'sessions', 'queue', 'fan-out'],
    run: () => cb.onOpenBroadcast(),
  });

  if (snap.activeTabId !== null) {
    const tabId = snap.activeTabId;
    items.push({
      id: 'cmd:close-tab',
      group: 'command',
      label: 'Close Current Tab',
      hint: 'Close the focused tab',
      icon: '×',
      keywords: ['dismiss', 'remove'],
      run: () => cb.closeTab(tabId),
    });
  }

  // Mirrors Sidebar's add_favorite/remove_favorite invoke.
  if (snap.selection.kind === 'project') {
    const projectId = snap.selection.id;
    const project = indexById(snap.projects).get(projectId);
    const isFavorite = snap.favoriteProjectIds.includes(projectId);
    items.push({
      id: 'cmd:toggle-favorite',
      group: 'command',
      label: isFavorite
        ? `Unfavorite ${project?.name ?? 'Project'}`
        : `Favorite ${project?.name ?? 'Project'}`,
      hint: isFavorite ? 'Remove from favorites' : 'Pin this project to the favorites list',
      icon: isFavorite ? '★' : '☆',
      keywords: ['pin', 'star', 'bookmark'],
      run: async () => {
        if (isFavorite) {
          await invoke('remove_favorite', { projectId }).catch(logRejection('remove_favorite'));
          cb.removeFavoriteId(projectId);
        } else {
          await invoke('add_favorite', { projectId }).catch(logRejection('add_favorite'));
          cb.addFavoriteId(projectId);
        }
      },
    });
  }

  return items;
}
