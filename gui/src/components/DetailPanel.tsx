import { lazy, Suspense } from 'react';
import { useShallow } from 'zustand/shallow';
import { Session } from '../types';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import { indexById } from '../lib/byId';
import DetailEmptyState from './detail/DetailEmptyState';

// Lazy: only one of these three renders at a time, gated by `selection.kind`,
// and `selection.kind === 'none'` (no tab open) is the common launch state.
const ProjectDetail = lazy(() => import('./detail/ProjectDetail'));
const SessionDetail = lazy(() => import('./detail/SessionDetail'));
const TerminalDetail = lazy(() => import('./detail/TerminalDetail'));

interface DetailPanelProps {
  onNewSession?: (initialPath?: string) => void;
  /** Open the fan-out modal anchored at a directory. */
  onFanOut?: (initialPath?: string) => void;
  onForked?: (session: Session) => void;
}

/**
 * Routes the current selection to the matching detail view. Each view owns
 * its own data and handlers, hence separate components, not branches of one.
 *
 * A selection whose target is no longer in the store falls back to the empty
 * state, not null: this *is* the content area whenever no tab is open, and a
 * selection can outlive its target (a deleted project, a session dropped by
 * a refresh), so this path is reachable.
 */
export default function DetailPanel({ onNewSession, onFanOut, onForked }: DetailPanelProps) {
  const selection = useUiStore((s) => s.selection);
  const { projects, sessions, supportingTerminals } = useDomainStore(
    useShallow((s) => ({
      projects: s.projects,
      sessions: s.sessions,
      supportingTerminals: s.supportingTerminals,
    })),
  );

  if (selection.kind === 'none') {
    return <DetailEmptyState />;
  }

  if (selection.kind === 'project') {
    const project = indexById(projects).get(selection.id);
    if (!project) return <DetailEmptyState />;
    return (
      <Suspense fallback={null}>
        <ProjectDetail project={project} onNewSession={onNewSession} onFanOut={onFanOut} />
      </Suspense>
    );
  }

  if (selection.kind === 'session') {
    const session = indexById(sessions).get(selection.id);
    if (!session) return <DetailEmptyState />;
    return (
      <Suspense fallback={null}>
        <SessionDetail
          session={session}
          project={indexById(projects).get(session.project_id)}
          onNewSession={onNewSession}
          onForked={onForked}
        />
      </Suspense>
    );
  }

  // A supporting terminal.
  const terminal = indexById(supportingTerminals).get(selection.id);
  if (!terminal) return <DetailEmptyState />;
  const owner = indexById(sessions).get(terminal.session_id);
  return (
    <Suspense fallback={null}>
      <TerminalDetail
        terminal={terminal}
        session={owner}
        project={owner ? indexById(projects).get(owner.project_id) : undefined}
      />
    </Suspense>
  );
}
