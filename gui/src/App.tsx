import { lazy, Suspense, useCallback, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useShallow } from 'zustand/shallow';
import { useDomainStore } from './stores/domain';
import { useUiStore } from './stores/ui';
import { useTauriEvents } from './hooks/useTauriEvents';
import { useWindowTitle } from './hooks/useWindowTitle';
import { useVisibleTabs } from './hooks/useVisibleTabs';
import { usePaneLayout } from './hooks/usePaneLayout';
import { useSplitPane } from './hooks/useSplitPane';
import { useLazyRestoreResume } from './hooks/useLazyRestoreResume';
import { useMountedTabs } from './hooks/useMountedTabs';
import { MAX_SIDEBAR_PX, SIDEBAR_KEY_STEP_PX, useSidebarResize } from './hooks/useSidebarResize';
import { useGlobalShortcuts } from './hooks/useGlobalShortcuts';
import { useTabOrderPersistence } from './hooks/useTabOrderPersistence';
import { useStartupRestore } from './hooks/useStartupRestore';
import { useSessionTerminalTabs } from './hooks/useSessionTerminalTabs';
import { useStartShellTab } from './hooks/useStartShellTab';
import { useSoakVitals } from './hooks/useSoakVitals';
import { usePromptQueue } from './hooks/usePromptQueue';
import {
  useActiveTabRehome,
  useAppearanceTheme,
  useConfigCorruptionNotice,
  useConfigHotReload,
  useConfigWarningNotice,
  useFileDrop,
  useFrontmostSync,
  useMenuCommands,
  useSettingsMenuListener,
  useTranscriptStorageNotice,
} from './hooks/useAppChrome';
import Sidebar from './components/Sidebar';
import TabBar from './components/TabBar';
import TerminalTab from './components/TerminalTab';
import PaneDividers from './components/PaneDividers';
import DetailPanel from './components/DetailPanel';
import StatusBar from './components/StatusBar';
import StatusAnnouncer from './components/StatusAnnouncer';
import { armFanOutPrompt } from './lib/pendingPrompt';
import NotificationStack from './components/NotificationStack';
import UndoBanner from './components/UndoBanner';
import TranscriptViewer from './components/TranscriptViewer';
import SpotlightTour from './components/SpotlightTour';
import PanelErrorBoundary from './components/PanelErrorBoundary';
import { Project, Session } from './types';
import { SETTINGS_SECTIONS, type SettingsSectionId } from './lib/settingsSections';

import { paneGeometry } from './lib/splitPanes';
import { sessionIdForTab } from './lib/selection';
import { notifyError } from './lib/notifications';
import { explainToolSpawnError } from './lib/toolErrors';
import { spawnPtyForTab } from './lib/ptySpawn';
import { effectiveFontFamily } from './lib/fonts';
import styles from './App.module.css';

/**
 * Panels that only exist after an explicit user action, split out of the
 * initial chunk — together a large share of a ~910 KB script the WebView had
 * to parse before the first prompt appeared.
 *
 * Only components already gated behind a condition are listed.
 * `TranscriptViewer` is deliberately not here: mounted unconditionally, it
 * returns null from its own store read, so lazy-importing it would fetch the
 * chunk at mount for nothing. `StatusBar`, `Sidebar`, `TabBar`, `TerminalTab`
 * are the first paint and stay eager.
 */
const MissionControl = lazy(() => import('./components/MissionControl'));
const AttentionInbox = lazy(() => import('./components/AttentionInbox'));
const Overview = lazy(() => import('./components/Overview'));
const Digest = lazy(() => import('./components/Digest'));
const ColorPicker = lazy(() => import('./components/ColorPicker'));
const NewSessionModal = lazy(() => import('./components/NewSessionModal'));
const FanOutModal = lazy(() => import('./components/FanOutModal'));
const SettingsPanel = lazy(() => import('./components/SettingsPanel'));
const PromptTemplatesModal = lazy(() => import('./components/PromptTemplatesModal'));
const BroadcastPromptModal = lazy(() => import('./components/BroadcastPromptModal'));
const CommandPalette = lazy(() => import('./components/CommandPalette/CommandPalette'));
const CloseSessionConfirm = lazy(() => import('./components/CloseSessionConfirm'));
const TutorialOverlay = lazy(() => import('./components/TutorialOverlay'));
const SearchView = lazy(() => import('./components/SearchView'));
const FanOutCompare = lazy(() => import('./components/FanOutCompare'));

/**
 * Root component: composition and layout.
 *
 * Every cross-cutting behaviour (startup restore, sidebar resize, global
 * chords, tab-order persistence, mount recency, window-chrome sync) lives in
 * its own hook under `src/hooks/`. This file is the wiring plus layout tree —
 * a second concern belongs in a hook, not here.
 */
export default function App() {
  const { activeTabs, upsertSession, setProjects, appearance } = useDomainStore(
    useShallow((s) => ({
      activeTabs: s.activeTabs,
      upsertSession: s.upsertSession,
      setProjects: s.setProjects,
      appearance: s.appearance,
    })),
  );
  // Derived booleans/lookups, not the raw array: the array's identity changes
  // on every session field anywhere, and App has no per-pane props to gate —
  // that's TerminalTab's own job (see its memo comparator).
  const hasLiveSessions = useDomainStore((s) =>
    s.sessions.some((x) => x.status === 'active' || x.status === 'waiting'),
  );
  const hasWaitingSessions = useDomainStore((s) => s.sessions.some((x) => x.status === 'waiting'));
  const {
    activeTabId,
    selection,
    missionControlActive,
    attentionInboxActive,
    attentionInboxOpenOnLaunch,
    overviewActive,
    digestActive,
    setActiveTab,
    setSelection,
    inAppNotifications,
    removeInAppNotification,
    mutedNotificationKinds,
    toggleNotificationKindMuted,
    setNotificationCentreOpen,
    pendingCloseConfirm,
    fanOutCompare,
    paletteSeed,
  } = useUiStore(
    useShallow((s) => ({
      activeTabId: s.activeTabId,
      selection: s.selection,
      missionControlActive: s.missionControlActive,
      attentionInboxActive: s.attentionInboxActive,
      attentionInboxOpenOnLaunch: s.attentionInboxOpenOnLaunch,
      overviewActive: s.overviewActive,
      digestActive: s.digestActive,
      setActiveTab: s.setActiveTab,
      setSelection: s.setSelection,
      inAppNotifications: s.inAppNotifications,
      removeInAppNotification: s.removeInAppNotification,
      mutedNotificationKinds: s.mutedNotificationKinds,
      toggleNotificationKindMuted: s.toggleNotificationKindMuted,
      setNotificationCentreOpen: s.setNotificationCentreOpen,
      pendingCloseConfirm: s.pendingCloseConfirm,
      fanOutCompare: s.fanOutCompare,
      paletteSeed: s.paletteSeed,
    })),
  );

  const [colorPickerProjectId, setColorPickerProjectId] = useState<number | null>(null);
  const [newSessionState, setNewSessionState] = useState<{ initialPath?: string } | null>(null);
  const [fanOutState, setFanOutState] = useState<{ initialPath?: string } | null>(null);
  // `null` = closed. A section id opens the drawer scrolled to that section,
  // which is what the palette's per-section rows and the Help menu need.
  const [settingsSection, setSettingsSection] = useState<SettingsSectionId | null>(null);
  const [showPalette, setShowPalette] = useState(false);
  const [showTutorial, setShowTutorial] = useState(false);
  const [showTour, setShowTour] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  // Seeds the query box when search opens via a shortcut into a specific
  // filter (the palette's "Failed Sessions This Week") rather than a blank
  // search; cleared on close so the next plain open starts empty.
  const [searchSeed, setSearchSeed] = useState<string | null>(null);
  // `null` = closed. `'manage'` hides the Use action; `'insert'` wires it to
  // queue the filled prompt into whatever session is focused when opened.
  const [promptTemplatesMode, setPromptTemplatesMode] = useState<'insert' | 'manage' | null>(null);
  // `null` = closed. A non-null array seeds the modal's own selection (still
  // filtered to sessions actually waiting) — empty when opened from the palette.
  const [broadcastSelection, setBroadcastSelection] = useState<number[] | null>(null);

  const selectedSessionId = selection.kind === 'session' ? selection.id : null;

  // Compiled out entirely unless the build set `SHIBATERM_SOAK`; see the hook.
  useSoakVitals();
  // Files dragged from the desktop type their paths into the pane under them.
  useFileDrop();
  // Tabs whose session/terminal is live, plus restored-dormant ones held open
  // until focused. Shared hook so StatusBar computes the identical set.
  const { visibleTabs, selectedProjectId } = useVisibleTabs();
  const { panes, direction, inputTargets, zoomedTabId } = usePaneLayout(visibleTabs);
  // Measured at split time so the pane ceiling is what this window fits.
  const panesRef = useRef<HTMLDivElement | null>(null);
  // Zoomed or not, every pane's tab stays pinned against LRU eviction — the
  // zoomed-out ones are hidden, not gone, and must still hold their terminal.
  const paneTabIds = useMemo(() => panes.map((pane) => pane.tabId), [panes]);
  const paneRects = useMemo(() => {
    // Zoomed: only the zoomed tab renders, at the full area — same shape a
    // single unsplit tab gets, so TerminalTab needs no zoom-specific case.
    if (zoomedTabId !== null) {
      return new Map([[zoomedTabId, { offset: '0px', size: '100%', axis: direction }]]);
    }
    const geometry = panes.length > 1 ? paneGeometry(panes) : [];
    return new Map(
      panes.map((pane, i) => [
        pane.tabId,
        geometry[i] === undefined ? undefined : { ...geometry[i], axis: direction },
      ]),
    );
  }, [panes, direction, zoomedTabId]);
  // Panes stay mounted regardless of LRU recency — evicting one would leave a
  // hole in the split with no way back.
  const mountedTabs = useMountedTabs(activeTabs, activeTabId, paneTabIds);
  const sidebar = useSidebarResize();
  const tabOrder = useTabOrderPersistence(activeTabs);

  const { reload } = useStartupRestore({
    applySidebarConfig: sidebar.applyPersistedConfig,
    onRestoreSettled: tabOrder.openGate,
  });

  /**
   * Spawn and focus a freshly created session.
   *
   * Returns the error message instead of notifying: the New Session form
   * stays open with the reason in place, so the directory, tool, branch and
   * host the user typed are not thrown away over a missing binary.
   */
  const spawnNewSession = useCallback(
    async (session: Session): Promise<string | null> => {
      upsertSession(session);
      // Refresh the project list so a brand-new project appears in the sidebar.
      invoke<Project[]>('list_projects')
        .then(setProjects)
        .catch((err) => notifyError('Failed to refresh projects', err));
      try {
        await spawnPtyForTab(session.id, () => invoke('resume_session', { sessionId: session.id }));
      } catch (e) {
        // Row exists in the DB either way, so correct its status to 'ended'
        // (dormant) rather than dropping it from the store, which the next
        // monitor scan would just put back.
        upsertSession({ ...session, status: 'ended' });
        return explainToolSpawnError(session.tool, e);
      }
      useDomainStore.getState().openTab(session.id);
      setSelection({ kind: 'session', id: session.id });
      return null;
    },
    [upsertSession, setProjects, setSelection],
  );

  const handleNewSession = useCallback(
    async (session: Session) => {
      setNewSessionState(null);
      const err = await spawnNewSession(session);
      if (err !== null) notifyError('Failed to start session', err);
    },
    [spawnNewSession],
  );

  const startShellTab = useStartShellTab(handleNewSession);
  const splitPane = useSplitPane(visibleTabs, panesRef);

  useTauriEvents();
  useWindowTitle();
  useLazyRestoreResume();
  useSessionTerminalTabs(selectedSessionId);
  useFrontmostSync();
  usePromptQueue();
  useConfigCorruptionNotice();
  useConfigWarningNotice();
  useTranscriptStorageNotice();
  useConfigHotReload(sidebar.applyPersistedConfig);
  useAppearanceTheme(appearance);
  useSettingsMenuListener(() => setSettingsSection(SETTINGS_SECTIONS[0].id));
  useActiveTabRehome(visibleTabs, activeTabId, selectedProjectId);
  const runShortcutAction = useGlobalShortcuts({
    onOpenPalette: () => setShowPalette(true),
    onNewSession: () => setNewSessionState({}),
    onNewShellTab: startShellTab,
    onSplitPane: splitPane,
    onToggleSidebar: sidebar.toggleCollapsed,
    onSearchHistory: () => setShowSearch(true),
  });
  useMenuCommands({
    runShortcut: runShortcutAction,
    onFanOut: () => setFanOutState({}),
    onSearchFailedThisWeek: () => {
      setSearchSeed('failed:on');
      setShowSearch(true);
    },
    onOpenPromptTemplates: setPromptTemplatesMode,
    onOpenBroadcast: () => setBroadcastSelection([]),
    onShowTutorial: () => setShowTutorial(true),
    onStartTour: () => setShowTour(true),
    onShowShortcuts: () => setSettingsSection('shortcuts'),
    onShowIntegrations: () => setSettingsSection('integrations'),
  });

  // Explicit toggle always wins; otherwise takes the empty state when there
  // are live sessions. Never unmounts terminals — display-toggled instead.
  // The inbox pre-empts Mission Control's default only when the user opted
  // into it as the launch view and there's actually something waiting —
  // an empty inbox at launch would be a worse first screen than the dashboard.
  const showAttentionInbox =
    attentionInboxActive ||
    (!missionControlActive &&
      attentionInboxOpenOnLaunch &&
      visibleTabs.length === 0 &&
      selection.kind === 'none' &&
      hasWaitingSessions);
  const showMissionControl =
    !showAttentionInbox &&
    (missionControlActive ||
      (visibleTabs.length === 0 && selection.kind === 'none' && hasLiveSessions));
  const showTabs = visibleTabs.length > 0 && !showMissionControl && !showAttentionInbox;

  return (
    <div
      className={styles.app}
      data-dragging={sidebar.isDragging || undefined}
      // The font family is a free-form user string, so it stays inline.
      style={{ fontFamily: effectiveFontFamily(appearance.font_family) }}
    >
      {/* One boundary per lazy panel, not one at the root: a root boundary
          re-suspends everything under it — including the already-mounted,
          always-on terminal panes — the first time any panel's chunk loads.
          `fallback={null}`: chunks load from the local bundle in a frame or
          two, and a spinner that flashes for one frame is worse than nothing. */}
      <>
        <NotificationStack
          queue={inAppNotifications}
          mutedKinds={mutedNotificationKinds}
          activeTabs={activeTabs}
          onDismiss={removeInAppNotification}
          onSelectSession={(sessionId, focusTab) => {
            setSelection({ kind: 'session', id: sessionId });
            if (focusTab) setActiveTab(sessionId);
          }}
          onMute={toggleNotificationKindMuted}
          onOpenSettings={setSettingsSection}
          onOpenCentre={() => setNotificationCentreOpen(true)}
        />
        <div className={styles.body}>
          {/* `role="presentation"`: hover-peek is an enhancement, not the way
            in (sidebar contents stay in focus order), so the rail carries no
            semantics and must not become a tab stop. */}
          <div
            className={sidebar.peeking ? styles.sidebarRailPeeking : styles.sidebarRail}
            style={sidebar.peeking ? { width: sidebar.width } : undefined}
            role="presentation"
            onMouseEnter={sidebar.startPeek}
            onMouseLeave={sidebar.schedulePeekEnd}
          >
            <Sidebar
              width={sidebar.width}
              onOpenColorPicker={setColorPickerProjectId}
              onNewSession={() => setNewSessionState({})}
              onBroadcast={setBroadcastSelection}
            />
          </div>

          {/* Drag handle. `role="separator"` with a tab stop and arrow keys —
            the only way to resize the sidebar, so it needs a keyboard path.
            ARIA value range lets a screen reader announce width changes. */}
          {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions --
            `separator` is a *widget* role once it is focusable, which this one
            is (tabIndex + arrow keys below); jsx-a11y classifies the role
            statically and cannot see that. */}
          <div
            className={sidebar.peeking ? styles.dragHandlePeeking : styles.dragHandle}
            style={sidebar.peeking ? { left: sidebar.width } : undefined}
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize sidebar"
            aria-valuenow={sidebar.width}
            aria-valuemin={0}
            aria-valuemax={MAX_SIDEBAR_PX}
            tabIndex={0}
            onMouseEnter={sidebar.startPeek}
            onMouseLeave={sidebar.schedulePeekEnd}
            onMouseDown={sidebar.beginDrag}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
              e.preventDefault();
              sidebar.nudgeWidth(
                e.key === 'ArrowLeft' ? -SIDEBAR_KEY_STEP_PX : SIDEBAR_KEY_STEP_PX,
              );
            }}
          />

          {/* position:relative anchors the Overview overlay (absolute, inset 0)
            to just the content area, leaving terminals below untouched. */}
          <div className={styles.content}>
            {showTabs && (
              <div data-tour="tabs">
                <TabBar tabs={visibleTabs} paneTabIds={paneTabIds} />
              </div>
            )}
            {/* Keep TerminalTabs mounted (display:none when inactive, not
              unmounted) to preserve xterm.js state and scrollback.
              `mountedTabs` bounds the set via LRU; keys stay tabId so
              surviving tabs are never remounted on eviction.

              Stays ONE flat list even when split: each pane is geometry
              handed to its tab, never a change of parent — re-parenting a
              TerminalTab would remount it and lose its xterm scrollback. */}
            <div
              ref={panesRef}
              className={styles.panes}
              style={{ display: showTabs ? 'block' : 'none' }}
            >
              {mountedTabs.map((tabId) => (
                <TerminalTab
                  key={tabId}
                  tabId={tabId}
                  visible={paneRects.has(tabId)}
                  rect={paneRects.get(tabId)}
                  showFocusRing={panes.length > 1 && activeTabId === tabId}
                  zoomed={zoomedTabId === tabId}
                  inputTargets={inputTargets}
                  runShortcut={runShortcutAction}
                />
              ))}
              {/* Dividers imply a resizable split; zoomed shows one pane full-size
                  with nothing to drag, same as an unsplit tab. */}
              {zoomedTabId === null && <PaneDividers panes={panes} direction={direction} />}
            </div>
            {showAttentionInbox && (
              <PanelErrorBoundary label="Attention Inbox">
                <Suspense fallback={null}>
                  <AttentionInbox />
                </Suspense>
              </PanelErrorBoundary>
            )}
            {showMissionControl && (
              <PanelErrorBoundary label="Mission Control">
                <Suspense fallback={null}>
                  <MissionControl />
                </Suspense>
              </PanelErrorBoundary>
            )}
            {!showMissionControl && !showAttentionInbox && visibleTabs.length === 0 && (
              <DetailPanel
                onNewSession={(initialPath) =>
                  setNewSessionState(initialPath ? { initialPath } : {})
                }
                onFanOut={(initialPath) => setFanOutState(initialPath ? { initialPath } : {})}
                onForked={(session) => void handleNewSession(session)}
              />
            )}
            {overviewActive && (
              <PanelErrorBoundary label="Overview">
                <Suspense fallback={null}>
                  <Overview />
                </Suspense>
              </PanelErrorBoundary>
            )}
            {/* Mounted only while open — fetches on mount, not worth keeping
              alive behind a closed overlay. Trends is a tab inside Digest, so
              this boundary covers it too. */}
            {digestActive && (
              <PanelErrorBoundary label="Digest">
                <Suspense fallback={null}>
                  <Digest />
                </Suspense>
              </PanelErrorBoundary>
            )}
          </div>
        </div>

        <StatusBar
          onOpenSettings={(section) => setSettingsSection(section ?? SETTINGS_SECTIONS[0].id)}
          onRunAction={runShortcutAction}
        />
        {/* Mounted once, at the root — a live region must exist before the
          text lands in it, so one created per event announces nothing. */}
        <StatusAnnouncer />

        {colorPickerProjectId !== null && (
          <PanelErrorBoundary label="Color picker" onDismiss={() => setColorPickerProjectId(null)}>
            <Suspense fallback={null}>
              <ColorPicker
                projectId={colorPickerProjectId}
                onClose={() => setColorPickerProjectId(null)}
              />
            </Suspense>
          </PanelErrorBoundary>
        )}

        {newSessionState && (
          <PanelErrorBoundary label="New session" onDismiss={() => setNewSessionState(null)}>
            <Suspense fallback={null}>
              <NewSessionModal
                initialPath={newSessionState.initialPath}
                onClose={() => setNewSessionState(null)}
                onStart={async (session) => {
                  const err = await spawnNewSession(session);
                  if (err === null) setNewSessionState(null);
                  return err;
                }}
              />
            </Suspense>
          </PanelErrorBoundary>
        )}

        {fanOutState && (
          <PanelErrorBoundary label="Fan-out" onDismiss={() => setFanOutState(null)}>
            <Suspense fallback={null}>
              <FanOutModal
                initialPath={fanOutState.initialPath}
                onClose={() => setFanOutState(null)}
                onStarted={async (session, prompt) => {
                  // Before the spawn, not after: the prompt delivers on the
                  // session's first output byte, which can land before
                  // `handleNewSession` returns.
                  armFanOutPrompt(session.id, prompt);
                  await handleNewSession(session);
                }}
              />
            </Suspense>
          </PanelErrorBoundary>
        )}

        {/* Undo restores rows with primary keys intact, so the same full
          refresh the post-import path uses is enough. */}
        <UndoBanner
          onUndone={() => {
            void reload(false);
          }}
        />

        {settingsSection !== null && (
          <PanelErrorBoundary label="Settings" onDismiss={() => setSettingsSection(null)}>
            <Suspense fallback={null}>
              <SettingsPanel
                initialSection={settingsSection}
                onClose={() => setSettingsSection(null)}
                onImportApplied={() => {
                  void reload(false);
                }}
              />
            </Suspense>
          </PanelErrorBoundary>
        )}

        {showTutorial && (
          <PanelErrorBoundary label="Tutorial" onDismiss={() => setShowTutorial(false)}>
            <Suspense fallback={null}>
              <TutorialOverlay
                onClose={() => setShowTutorial(false)}
                // Hands off rather than layering: the tour points at the sidebar,
                // which the tutorial dialog is covering.
                onStartTour={() => {
                  setShowTutorial(false);
                  setShowTour(true);
                }}
              />
            </Suspense>
          </PanelErrorBoundary>
        )}

        {/* Not lazy, unlike the tutorial: it is a hundred lines with no inline
            SVG, and a Suspense boundary here would flash over the very UI it
            is about to point at. */}
        {showTour && <SpotlightTour onClose={() => setShowTour(false)} />}

        {/* Palette is a jumper (eight sessions, one line each) — wrong shape
            for "what did I try last time", hence a separate results page. */}
        {showSearch && (
          <PanelErrorBoundary
            label="Search"
            onDismiss={() => {
              setShowSearch(false);
              setSearchSeed(null);
            }}
          >
            <Suspense fallback={null}>
              <SearchView
                onClose={() => {
                  setShowSearch(false);
                  setSearchSeed(null);
                }}
                initialQuery={searchSeed ?? undefined}
              />
            </Suspense>
          </PanelErrorBoundary>
        )}

        {/* Reads its own open state from the store; both openers are
            elsewhere in the tree. */}
        {fanOutCompare !== null && (
          <PanelErrorBoundary
            label="Fan-out compare"
            onDismiss={() => useUiStore.getState().showFanOutCompare(null)}
          >
            <Suspense fallback={null}>
              <FanOutCompare
                group={fanOutCompare}
                onClose={() => useUiStore.getState().showFanOutCompare(null)}
              />
            </Suspense>
          </PanelErrorBoundary>
        )}

        {/* Mount only while open: CommandPalette rebuilds its (~12KB) item set
          on every store change, and the domain store writes every ~2s monitor
          tick — an always-mounted palette would rebuild continuously behind a
          closed UI. Renders null when !open anyway, so behaviourally
          equivalent (no exit animation). */}
        {/* TranscriptViewer reads its own open/closed state from the UI store
          (openers are elsewhere in the tree) and renders null when closed. */}
        <TranscriptViewer />

        {(showPalette || paletteSeed !== null) && (
          <PanelErrorBoundary
            label="Command palette"
            onDismiss={() => {
              setShowPalette(false);
              useUiStore.getState().clearPaletteSeed();
            }}
          >
            <Suspense fallback={null}>
              <CommandPalette
                open={showPalette || paletteSeed !== null}
                onClose={() => {
                  setShowPalette(false);
                  useUiStore.getState().clearPaletteSeed();
                }}
                onOpenSettings={(section?: SettingsSectionId) =>
                  setSettingsSection(section ?? SETTINGS_SECTIONS[0].id)
                }
                onShowTutorial={() => setShowTutorial(true)}
                onStartTour={() => setShowTour(true)}
                onSearchHistory={() => setShowSearch(true)}
                onSearchFailedThisWeek={() => {
                  setSearchSeed('failed:on');
                  setShowSearch(true);
                }}
                onNewSession={() => setNewSessionState({})}
                onFanOut={() => setFanOutState({})}
                onFork={(session) => void handleNewSession(session)}
                onSplitPane={splitPane}
                onOpenPromptTemplates={setPromptTemplatesMode}
                onOpenBroadcast={() => setBroadcastSelection([])}
                initialQuery={paletteSeed ?? undefined}
              />
            </Suspense>
          </PanelErrorBoundary>
        )}

        {promptTemplatesMode !== null && (
          <PanelErrorBoundary
            label="Prompt templates"
            onDismiss={() => setPromptTemplatesMode(null)}
          >
            <Suspense fallback={null}>
              <PromptTemplatesModal
                onClose={() => setPromptTemplatesMode(null)}
                onUse={
                  promptTemplatesMode === 'insert'
                    ? (text) => {
                        if (activeTabId === null) return;
                        const sessionId = sessionIdForTab(
                          activeTabId,
                          useDomainStore.getState().supportingTerminals,
                        );
                        if (sessionId !== null)
                          useUiStore.getState().enqueuePrompt(sessionId, text);
                      }
                    : undefined
                }
              />
            </Suspense>
          </PanelErrorBoundary>
        )}

        {broadcastSelection !== null && (
          <PanelErrorBoundary
            label="Broadcast prompt"
            onDismiss={() => setBroadcastSelection(null)}
          >
            <Suspense fallback={null}>
              <BroadcastPromptModal
                onClose={() => setBroadcastSelection(null)}
                initialSelection={broadcastSelection}
              />
            </Suspense>
          </PanelErrorBoundary>
        )}

        {pendingCloseConfirm && (
          <PanelErrorBoundary label="Close session confirmation">
            <Suspense fallback={null}>
              <CloseSessionConfirm label={pendingCloseConfirm.label} />
            </Suspense>
          </PanelErrorBoundary>
        )}
      </>
    </div>
  );
}
