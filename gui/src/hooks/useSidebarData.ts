import { useMemo } from 'react';
import { useShallow } from 'zustand/shallow';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import {
  detectAiToolBySession,
  duplicateProjectNames,
  filterFavorites,
  filterProjectsByName,
  filterSessions,
  groupTerminalsBySession,
  indexProjectsById,
  sortActiveSessions,
} from '../lib/sidebarData';

/**
 * Every memoised derivation the Sidebar renders from.
 *
 * Split out of the component for the same reason `App.tsx` was: the
 * derivations and the markup change for unrelated reasons, and keeping them
 * together made both untestable. The rules themselves live in
 * `lib/sidebarData` as pure functions; this hook only wires them to the store
 * and pins the memo dependencies.
 */
export function useSidebarData(search: string) {
  const {
    projects,
    sessions,
    supportingTerminals,
    terminalActiveProcesses,
    activeTabs,
    favoriteProjectIds,
  } = useDomainStore(
    useShallow((s) => ({
      projects: s.projects,
      sessions: s.sessions,
      supportingTerminals: s.supportingTerminals,
      terminalActiveProcesses: s.terminalActiveProcesses,
      activeTabs: s.activeTabs,
      favoriteProjectIds: s.favoriteProjectIds,
    })),
  );

  const pendingRestoreResume = useUiStore((s) => s.pendingRestoreResume);

  const projectById = useMemo(() => indexProjectsById(projects), [projects]);

  // The set the sidebar renders "not running" from, and the one
  // `sortActiveSessions` admits by, so list and row cue can't disagree.
  //
  // Intersected with `activeTabs`, not taken from `pendingRestoreResume`
  // alone: membership there only drops when the session goes live, so it
  // outlives closing the tab. Unlike other consumers, this list has no other
  // filter, so without the intersection a closed dormant tab keeps its row
  // for the whole run.
  const dormantSessionIds = useMemo(() => {
    const openTabs = new Set<number>(activeTabs);
    return new Set(pendingRestoreResume.filter((id) => openTabs.has(id)));
  }, [pendingRestoreResume, activeTabs]);

  const activeSessions = useMemo(
    () =>
      filterSessions(
        sortActiveSessions(sessions, projectById, dormantSessionIds),
        projectById,
        search,
      ),
    [sessions, projectById, dormantSessionIds, search],
  );

  const duplicateNames = useMemo(() => duplicateProjectNames(projects), [projects]);

  const filteredProjects = useMemo(
    () => filterProjectsByName(projects, search),
    [projects, search],
  );

  const filteredFavorites = useMemo(
    () => filterFavorites(favoriteProjectIds, projectById, search),
    [favoriteProjectIds, projectById, search],
  );

  const terminalsBySession = useMemo(
    () => groupTerminalsBySession(supportingTerminals, activeTabs),
    [supportingTerminals, activeTabs],
  );

  const aiToolBySession = useMemo(
    () => detectAiToolBySession(terminalsBySession, terminalActiveProcesses),
    [terminalsBySession, terminalActiveProcesses],
  );

  return {
    projectById,
    activeSessions,
    dormantSessionIds,
    duplicateNames,
    filteredProjects,
    filteredFavorites,
    terminalsBySession,
    aiToolBySession,
  };
}
