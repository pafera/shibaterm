import { useCallback, useMemo, useState } from 'react';
import { useShallow } from 'zustand/shallow';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import { useSpawnShell } from '../hooks/useSpawnShell';
import { useCloseSession } from '../hooks/useCloseSession';
import { useCloseTab } from '../hooks/useCloseTab';
import { useSidebarData } from '../hooks/useSidebarData';
import { useSidebarActions } from '../hooks/useSidebarActions';
import { useSidebarShortcuts } from '../hooks/useSidebarShortcuts';
import ActiveSessionList from './sidebar/ActiveSessionList';
import FavoritesList from './sidebar/FavoritesList';
import ProjectList from './sidebar/ProjectList';
import SidebarSearch from './sidebar/SidebarSearch';
import styles from './Sidebar.module.css';

interface SidebarProps {
  width: number;
  onOpenColorPicker: (projectId: number) => void;
  onNewSession: () => void;
  /** Open the broadcast modal, seeded with these session ids. */
  onBroadcast: (sessionIds: number[]) => void;
}

/**
 * Composition only: state that spans sections lives here, everything else is
 * a hook (`useSidebarData` for derivations, `useSidebarActions` for backend
 * calls, `useSidebarShortcuts` for keys) or a child component. Hover and
 * selection styling belong to `Sidebar.module.css`.
 */
export default function Sidebar({
  width,
  onOpenColorPicker,
  onNewSession,
  onBroadcast,
}: SidebarProps) {
  const [search, setSearch] = useState('');
  const [searching, setSearching] = useState(false);

  // Deliberately doesn't subscribe to `progressBySession`,
  // `activityBySession`, or `unreadSessions` — the monitor replaces all
  // three several times a second. Each row selects its own key.
  const { activeTabs, favoriteProjectIds } = useDomainStore(
    useShallow((s) => ({
      activeTabs: s.activeTabs,
      favoriteProjectIds: s.favoriteProjectIds,
    })),
  );
  const { selection, setSelection, overviewActive, toggleOverview } = useUiStore(
    useShallow((s) => ({
      selection: s.selection,
      setSelection: s.setSelection,
      overviewActive: s.overviewActive,
      toggleOverview: s.toggleOverview,
    })),
  );

  const {
    projectById,
    activeSessions,
    dormantSessionIds,
    duplicateNames,
    filteredProjects,
    filteredFavorites,
    terminalsBySession,
    aiToolBySession,
  } = useSidebarData(search);
  const actions = useSidebarActions();
  const spawnShell = useSpawnShell();
  const closeSession = useCloseSession();
  const closeTab = useCloseTab();

  // Stable identities: rows below are memoised, and a handler recreated
  // inline on every render (the monitor writes several times a second)
  // defeats the memo.
  const closeTerminal = useCallback((terminalId: number) => closeTab(-terminalId), [closeTab]);
  const selectProject = useCallback(
    (projectId: number) => setSelection({ kind: 'project', id: projectId }),
    [setSelection],
  );
  const showOverview = useCallback(() => toggleOverview(), [toggleOverview]);

  const shortcutHandlers = useMemo(
    () => ({
      onOpenSearch: () => setSearching(true),
      onOpenColorPicker,
      onResumeSession: actions.resumeSession,
      onSpawnProjectShell: actions.spawnProjectShell,
      onSpawnSessionShell: spawnShell,
    }),
    [onOpenColorPicker, actions.resumeSession, actions.spawnProjectShell, spawnShell],
  );
  useSidebarShortcuts(shortcutHandlers);

  return (
    <div
      className={styles.sidebar}
      style={{ width }}
      role="navigation"
      aria-label="Projects and sessions"
    >
      {/* Active sessions, favourites, and projects share one scrollbar so any
          of them can grow without clipping the others. They are three
          independent flat lists — a `role="tree"` here would be wrong, since
          tree children must all be `treeitem`s of one hierarchy. */}
      <div className={styles.scroll}>
        {/* Sits above Active Sessions so it reads as the top-level "see
            everything" entry. Cmd+Up does the same thing. */}
        <section className={styles.section}>
          <button
            type="button"
            className={styles.overviewRow}
            onClick={showOverview}
            aria-label="Show tab overview"
            aria-pressed={overviewActive}
          >
            <span className={styles.overviewIcon} aria-hidden="true">
              ▦
            </span>
            <span className={styles.overviewLabel}>Overview</span>
            <span className={styles.overviewCount}>{activeTabs.length}</span>
          </button>
        </section>

        {/* `data-tour`: the spotlight measures the real element rather than
            drawing a picture of it. See `components/SpotlightTour.tsx`. */}
        <div data-tour="sessions">
          <ActiveSessionList
            sessions={activeSessions}
            projectById={projectById}
            dormantSessionIds={dormantSessionIds}
            duplicateNames={duplicateNames}
            aiToolBySession={aiToolBySession}
            terminalsBySession={terminalsBySession}
            selectedSessionId={selection.kind === 'session' ? selection.id : null}
            onResume={actions.resumeSession}
            onClose={closeSession}
            onResumeTerminal={actions.resumeTerminal}
            onCloseTerminal={closeTerminal}
            onBroadcast={onBroadcast}
          />
        </div>

        <FavoritesList
          favoriteProjectIds={filteredFavorites}
          projectById={projectById}
          onOpen={actions.openFavorite}
          onRemove={actions.removeFavorite}
        />

        <div data-tour="projects">
          <ProjectList
            projects={filteredProjects}
            duplicateNames={duplicateNames}
            favoriteProjectIds={favoriteProjectIds}
            selectedProjectId={selection.kind === 'project' ? selection.id : null}
            onSelect={selectProject}
            onAddFavorite={actions.addFavorite}
            onNewSession={onNewSession}
          />
        </div>
      </div>

      <div data-tour="search">
        <SidebarSearch
          search={search}
          searching={searching}
          onSearchChange={setSearch}
          onSearchingChange={setSearching}
        />
      </div>
    </div>
  );
}
