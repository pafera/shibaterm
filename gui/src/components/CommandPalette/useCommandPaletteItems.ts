import { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { logRejection } from '../../lib/diagnosticLog';
import { useShallow } from 'zustand/shallow';
import { useDomainStore } from '../../stores/domain';
import { useUiStore } from '../../stores/ui';
import { useSpawnShell } from '../../hooks/useSpawnShell';
import { useCloseTab } from '../../hooks/useCloseTab';
import { useReopenClosedTab } from '../../hooks/useReopenClosedTab';
import { RecentProjectEntry, Session } from '../../types';
import type { SplitDirection } from '../../lib/splitPanes';
import { sessionIdForTab } from '../../lib/selection';
import { useHistorySearch } from '../../hooks/useHistorySearch';
import type { SettingsSectionId } from '../../lib/settingsSections';
import { buildPaletteItems, PaletteSnapshot, PaletteCallbacks } from './buildPaletteItems';
import { PaletteItem } from './types';

interface Args {
  open: boolean;
  /** Live palette query — drives the backend transcript search below. */
  query: string;
  /** `section` deep-links into the settings drawer; omitted opens at the top. */
  onOpenSettings: (section?: SettingsSectionId) => void;
  onNewSession: () => void;
  /** Open the fan-out modal. */
  onFanOut: () => void;
  /** Open the tutorial overlay. */
  onShowTutorial: () => void;
  /** Start the spotlight tour over the live UI. */
  onStartTour: () => void;
  /** Open the cross-session history search view. */
  onSearchHistory: () => void;
  /** Open history search with the "failed this week" chip already engaged. */
  onSearchFailedThisWeek: () => void;
  /** Hand a forked session row to the same follow-up a new one gets. */
  onFork: (session: Session) => void;
  onSplitPane: (direction: SplitDirection) => void;
  onOpenPromptTemplates: (mode: 'insert' | 'manage') => void;
  onOpenBroadcast: () => void;
}

// Palette is a jumper, not a results page — past a handful, refine the phrase instead.
const TRANSCRIPT_HIT_LIMIT = 8;

// Glue layer: subscribes to the store slice providers need, fetches recent
// projects once on open, assembles callbacks. Pure `buildPaletteItems` does
// the actual work, so provider logic can be tested without rendering React.
export function useCommandPaletteItems({
  open,
  query,
  onOpenSettings,
  onNewSession,
  onFanOut,
  onShowTutorial,
  onStartTour,
  onSearchHistory,
  onSearchFailedThisWeek,
  onFork,
  onSplitPane,
  onOpenPromptTemplates,
  onOpenBroadcast,
}: Args): PaletteItem[] {
  const domainSlice = useDomainStore(
    useShallow((s) => ({
      projects: s.projects,
      sessions: s.sessions,
      supportingTerminals: s.supportingTerminals,
      activeTabs: s.activeTabs,
      favoriteProjectIds: s.favoriteProjectIds,
      appearance: s.appearance,
      notifications: s.notifications,
      shortcuts: s.shortcuts,
      openTab: s.openTab,
      upsertSession: s.upsertSession,
      setSupportingTerminals: s.setSupportingTerminals,
      setAppearance: s.setAppearance,
      setNotifications: s.setNotifications,
      addFavoriteId: s.addFavoriteId,
      removeFavoriteId: s.removeFavoriteId,
    })),
  );
  const uiSlice = useUiStore(
    useShallow((s) => ({
      activeTabId: s.activeTabId,
      selection: s.selection,
      missionControlActive: s.missionControlActive,
      attentionInboxActive: s.attentionInboxActive,
      overviewActive: s.overviewActive,
      digestActive: s.digestActive,
      splitPanes: s.splitPanes,
      zoomedTabId: s.zoomedTabId,
      setActiveTab: s.setActiveTab,
      setSelection: s.setSelection,
      toggleMissionControl: s.toggleMissionControl,
      toggleAttentionInbox: s.toggleAttentionInbox,
      toggleOverview: s.toggleOverview,
      toggleDigest: s.toggleDigest,
      openTerminalSearch: s.openTerminalSearch,
      openTranscriptViewer: s.openTranscriptViewer,
      unsplitPanes: s.unsplitPanes,
      toggleZoomPane: s.toggleZoomPane,
    })),
  );
  const spawnShell = useSpawnShell();
  const closeTab = useCloseTab();
  const reopenClosedTab = useReopenClosedTab();

  const [recentProjects, setRecentProjects] = useState<RecentProjectEntry[]>([]);

  // Fetch once per open, not per keystroke; refetch on the open->true edge
  // so a stale cache doesn't show across re-opens.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    invoke<RecentProjectEntry[]>('list_recent_projects', { limit: 20 })
      .then((entries) => {
        if (!cancelled) setRecentProjects(entries);
      })
      .catch(logRejection('list_recent_projects'));
    return () => {
      cancelled = true;
    };
  }, [open]);

  // Probed rather than derived from tool name, same as the detail panel: which
  // tools can fork is a property of the resume spec, not a list to duplicate
  // here. `null` (including in-flight) hides the item rather than showing then failing.
  const [forkableSessionId, setForkableSessionId] = useState<number | null>(null);

  useEffect(() => {
    const tabId = uiSlice.activeTabId;
    if (!open || tabId === null || tabId <= 0) {
      setForkableSessionId(null);
      return;
    }
    let cancelled = false;
    invoke<boolean>('can_fork_session', { sessionId: tabId })
      .then((ok) => {
        if (!cancelled) setForkableSessionId(ok ? tabId : null);
      })
      .catch(() => {
        if (!cancelled) setForkableSessionId(null);
      });
    return () => {
      cancelled = true;
    };
  }, [open, uiSlice.activeTabId]);

  // Shared with `SearchView` so debounce/cancellation/round-trip logic lives
  // in one place. See `useHistorySearch`.
  const { transcriptHits, conversationHits, phrase } = useHistorySearch(
    query,
    open,
    TRANSCRIPT_HIT_LIMIT,
  );

  const items = useMemo(() => {
    const snap: PaletteSnapshot = {
      projects: domainSlice.projects,
      sessions: domainSlice.sessions,
      supportingTerminals: domainSlice.supportingTerminals,
      activeTabs: domainSlice.activeTabs,
      activeTabId: uiSlice.activeTabId,
      selection: uiSlice.selection,
      favoriteProjectIds: domainSlice.favoriteProjectIds,
      appearance: domainSlice.appearance,
      notifications: domainSlice.notifications,
      recentProjects,
      forkableSessionId,
      transcriptHits,
      conversationHits,
      transcriptQuery: phrase, // phrase without filter tokens; `since:7d` isn't a thing to highlight
      missionControlActive: uiSlice.missionControlActive,
      attentionInboxActive: uiSlice.attentionInboxActive,
      overviewActive: uiSlice.overviewActive,
      digestActive: uiSlice.digestActive,
      shortcuts: domainSlice.shortcuts,
      // Stored split, not resolved: `unsplitPanes` acts on the same stored
      // value, so a group filtered out of view can still be unsplit.
      paneCount: Math.max(uiSlice.splitPanes.length, 1),
      zoomedTabId: uiSlice.zoomedTabId,
      activeSessionId:
        uiSlice.activeTabId === null
          ? null
          : sessionIdForTab(uiSlice.activeTabId, domainSlice.supportingTerminals),
    };
    const cb: PaletteCallbacks = {
      setActiveTab: uiSlice.setActiveTab,
      setSelection: uiSlice.setSelection,
      openTab: domainSlice.openTab,
      upsertSession: domainSlice.upsertSession,
      setSupportingTerminals: domainSlice.setSupportingTerminals,
      setAppearance: domainSlice.setAppearance,
      setNotifications: domainSlice.setNotifications,
      addFavoriteId: domainSlice.addFavoriteId,
      removeFavoriteId: domainSlice.removeFavoriteId,
      spawnShell,
      closeTab,
      onOpenSettings,
      onNewSession,
      onFanOut,
      onShowTutorial,
      onStartTour,
      onSearchHistory,
      onSearchFailedThisWeek,
      toggleMissionControl: uiSlice.toggleMissionControl,
      toggleAttentionInbox: uiSlice.toggleAttentionInbox,
      toggleOverview: uiSlice.toggleOverview,
      toggleDigest: uiSlice.toggleDigest,
      openTerminalSearch: uiSlice.openTerminalSearch,
      reopenClosedTab,
      openTranscriptViewer: uiSlice.openTranscriptViewer,
      splitPane: onSplitPane,
      unsplitPanes: uiSlice.unsplitPanes,
      toggleZoomPane: uiSlice.toggleZoomPane,
      onOpenPromptTemplates,
      onOpenBroadcast,
      onFork,
    };
    return buildPaletteItems(snap, cb);
  }, [
    domainSlice,
    uiSlice,
    reopenClosedTab,
    recentProjects,
    forkableSessionId,
    conversationHits,
    transcriptHits,
    phrase,
    spawnShell,
    closeTab,
    onOpenSettings,
    onNewSession,
    onFanOut,
    onShowTutorial,
    onStartTour,
    onSearchHistory,
    onSearchFailedThisWeek,
    onSplitPane,
    onFork,
    onOpenPromptTemplates,
    onOpenBroadcast,
  ]);

  return items;
}
