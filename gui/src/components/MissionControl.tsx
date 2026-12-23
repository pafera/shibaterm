import { useCallback, useMemo, useState } from 'react';
import { useShallow } from 'zustand/shallow';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import { Session, SessionStatus } from '../types';
import { toolDisplayName } from '../lib/tool';
import { indexById } from '../lib/byId';
import { resumeSessionAndSelect } from '../lib/sessions';
import {
  sortLiveSessionsWaitingFirst,
  resolveStateEnteredMs,
  formatTimeInState,
} from '../lib/missionControl';
import { useSecondsClock } from '../hooks/useSecondsClock';
import { useCloseSession } from '../hooks/useCloseSession';
import styles from './MissionControl.module.css';
import { useRovingTabIndex } from '../hooks/useRovingTabIndex';
import { onSubmitKey } from '../lib/imeSubmit';

// Mirrors Sidebar's private STATUS_DOT (glyph + token color), defined
// locally so this doesn't reach into Sidebar's internals.
const STATUS_PILL: Record<'active' | 'waiting', { char: string; color: string; label: string }> = {
  active: { char: '●', color: 'var(--ui-accent-primary)', label: 'Active' },
  waiting: { char: '◉', color: 'var(--ui-status-waiting)', label: 'Waiting' },
};

function isLiveStatus(status: SessionStatus): status is 'active' | 'waiting' {
  return status === 'active' || status === 'waiting';
}

// Full-width live-session dashboard: one card per active/waiting session
// (waiting-first, then project name) with project, tool, status pill, live
// progress, and ticking time-in-state. Click resumes/focuses via shared flow.
export default function MissionControl() {
  const {
    sessions,
    projects,
    progressBySession,
    stateEnteredAt,
    openTab,
    upsertSession,
    setSupportingTerminals,
  } = useDomainStore(
    useShallow((s) => ({
      sessions: s.sessions,
      projects: s.projects,
      progressBySession: s.progressBySession,
      stateEnteredAt: s.stateEnteredAt,
      openTab: s.openTab,
      upsertSession: s.upsertSession,
      setSupportingTerminals: s.setSupportingTerminals,
    })),
  );
  const { setSelection } = useUiStore(
    useShallow((s) => ({
      setSelection: s.setSelection,
    })),
  );

  // `indexById`, not a local `useMemo` map: keyed on array identity, so this
  // shares one index with the other sites resolving a project.
  const projectById = indexById(projects);

  // `get_active_sessions` only sorts by project name; waiting-first is
  // applied here.
  const liveSessions = useMemo(
    () =>
      sortLiveSessionsWaitingFirst(
        sessions.filter((s) => isLiveStatus(s.status)),
        (id) => projectById.get(id)?.name ?? '',
      ),
    [sessions, projectById],
  );

  const roved = useRovingTabIndex(liveSessions.length, 'grid');

  // Route to the session's detail panel, not a second implementation.
  const handleOpenDetail = useCallback(
    (session: Session) => {
      setSelection({ kind: 'session', id: session.id });
      useUiStore.getState().setMissionControlActive(false);
    },
    [setSelection],
  );

  const handleResume = useCallback(
    (session: Session) => {
      void resumeSessionAndSelect(session, {
        openTab,
        setSelection,
        upsertSession,
        setSupportingTerminals,
      });
    },
    [openTab, setSelection, upsertSession, setSupportingTerminals],
  );

  return (
    <div className={styles.panel} role="region" aria-label="Mission Control">
      <div className={styles.header}>
        <span className={styles.title}>Mission Control</span>
        <span className={styles.subtitle}>
          {liveSessions.length} live {liveSessions.length === 1 ? 'session' : 'sessions'}
        </span>
      </div>

      {liveSessions.length === 0 ? (
        <div className={styles.empty}>No live sessions</div>
      ) : (
        /* One tab stop for the grid, arrows within it. Both axes, because it
           is a grid: Right/Down advance, Left/Up go back. */
        <div className={styles.grid} role="list" aria-label="Live sessions">
          {liveSessions.map((session, index) => {
            const project = projectById.get(session.project_id);
            const projectName = project?.name ?? 'Unknown';
            // Narrowed by the liveSessions filter; re-checked for TS.
            const pill = isLiveStatus(session.status) ? STATUS_PILL[session.status] : null;
            const stateEnteredMs = resolveStateEnteredMs(session, stateEnteredAt);
            const progress = progressBySession[session.id];
            return (
              <div key={session.id} className={styles.cardWrap} role="listitem">
                <button
                  type="button"
                  className={styles.card}
                  onClick={() => handleResume(session)}
                  aria-label={`Resume session: ${projectName} — ${session.tool}${
                    session.remote_host ? ` on ${session.remote_host}` : ''
                  }`}
                  {...roved.itemProps(index)}
                >
                  <span className={styles.cardHeader}>
                    <span className={styles.projectName}>{projectName}</span>
                    {/* Same reason the sidebar row carries one: a remote
                      session has no git context or diff. */}
                    {session.remote_host && (
                      <span className={styles.remote} title={`Runs on ${session.remote_host}`}>
                        ⇄ {session.remote_host}
                      </span>
                    )}
                    {pill && (
                      <span
                        className={styles.pill}
                        style={{ color: pill.color }}
                        aria-label={`Status: ${session.status}`}
                      >
                        <span aria-hidden="true">{pill.char}</span>
                        {pill.label}
                      </span>
                    )}
                  </span>
                  <span className={styles.tool}>{toolDisplayName(session.tool)}</span>
                  {progress && (
                    <span className={styles.progress} aria-label={`Activity: ${progress}`}>
                      {progress}
                    </span>
                  )}
                  <TimeInState prefix={pill ? `${pill.label} for ` : ''} sinceMs={stateEnteredMs} />
                </button>
                <CardActions session={session} onOpenDetail={handleOpenDetail} />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/**
 * Per-card actions: queue a prompt, open the session's detail, stop it.
 *
 * The queue input is inline because "this one just finished, send it the
 * next step" is what watching several sessions at once is for. "Details"
 * routes to the detail panel rather than duplicating diff/metrics/timeline
 * on a card this small.
 *
 * Siblings of the card button, not children: a button inside a button is
 * invalid, and each must be reachable without firing the card's own resume.
 */
function CardActions({
  session,
  onOpenDetail,
}: {
  session: Session;
  onOpenDetail: (session: Session) => void;
}) {
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const enqueuePrompt = useUiStore((s) => s.enqueuePrompt);
  const queued = useUiStore((s) => s.promptQueues[session.id]?.length ?? 0);
  const closeSession = useCloseSession();

  const submit = () => {
    if (draft.trim() === '') return;
    const refused = enqueuePrompt(session.id, draft);
    setError(refused);
    if (refused === null) setDraft('');
  };

  return (
    <div className={styles.actions}>
      <input
        className={styles.queueInput}
        value={draft}
        placeholder={queued > 0 ? `Queue another (${queued} waiting)…` : 'Queue a prompt…'}
        aria-label={`Queue a prompt for ${session.tool}`}
        onChange={(e) => {
          setDraft(e.target.value);
          setError(null);
        }}
        onKeyDown={(e) => {
          // Enter queues. No Shift+Enter newline: this is a one-line box on
          // a card, not the detail panel's textarea.
          onSubmitKey(e, () => {
            e.preventDefault();
            submit();
          });
        }}
      />
      <button
        type="button"
        className={styles.actionButton}
        onClick={() => onOpenDetail(session)}
        aria-label={`Open details for ${session.tool}`}
      >
        Details
      </button>
      {/* Routed through `useCloseSession`, which raises the confirmation
          required before killing a live session's child processes. */}
      <button
        type="button"
        className={styles.actionDanger}
        onClick={() => void closeSession(session.id)}
        aria-label={`Stop ${session.tool}`}
      >
        Stop
      </button>
      {error && (
        <span className={styles.actionError} role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

/**
 * The one thing on a card that changes without the session changing. Its own
 * component subscribed to the shared clock, so the tick re-renders this span
 * rather than the whole grid.
 */
function TimeInState({ prefix, sinceMs }: { prefix: string; sinceMs: number }) {
  const now = useSecondsClock();
  return (
    <span className={styles.timeInState}>
      {prefix}
      {formatTimeInState(now - sinceMs)}
    </span>
  );
}
