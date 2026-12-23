import { useCallback, useMemo } from 'react';
import { useShallow } from 'zustand/shallow';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import { Session } from '../types';
import { toolDisplayName } from '../lib/tool';
import { indexById } from '../lib/byId';
import { resumeSessionAndSelect } from '../lib/sessions';
import { sortWaitingOldestFirst } from '../lib/attentionInbox';
import { resolveStateEnteredMs, formatTimeInState } from '../lib/missionControl';
import { useSecondsClock } from '../hooks/useSecondsClock';
import { useRovingTabIndex } from '../hooks/useRovingTabIndex';
import styles from './AttentionInbox.module.css';

/**
 * Cross-project queue of every waiting session, oldest wait first — "what
 * should I answer next" across the whole app, not per-project. Reuses
 * Mission Control's time-in-state plumbing (`resolveStateEnteredMs`,
 * `formatTimeInState`) rather than a second implementation; the ordering
 * itself is `sortWaitingOldestFirst`, the one thing that differs from
 * Mission Control's waiting-first-then-active, per-project sort.
 */
export default function AttentionInbox() {
  const { sessions, projects, stateEnteredAt, openTab, upsertSession, setSupportingTerminals } =
    useDomainStore(
      useShallow((s) => ({
        sessions: s.sessions,
        projects: s.projects,
        stateEnteredAt: s.stateEnteredAt,
        openTab: s.openTab,
        upsertSession: s.upsertSession,
        setSupportingTerminals: s.setSupportingTerminals,
      })),
    );
  const { setSelection, attentionInboxOpenOnLaunch, setAttentionInboxOpenOnLaunch } = useUiStore(
    useShallow((s) => ({
      setSelection: s.setSelection,
      attentionInboxOpenOnLaunch: s.attentionInboxOpenOnLaunch,
      setAttentionInboxOpenOnLaunch: s.setAttentionInboxOpenOnLaunch,
    })),
  );

  const projectById = indexById(projects);

  const waiting = useMemo(
    () => sortWaitingOldestFirst(sessions, stateEnteredAt),
    [sessions, stateEnteredAt],
  );

  const roved = useRovingTabIndex(waiting.length, 'vertical');

  // One click resumes/focuses the session — the inbox's whole point is
  // getting out of it as fast as it got you in.
  const handleOpen = useCallback(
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
    <div className={styles.panel} role="region" aria-label="Attention inbox">
      <div className={styles.header}>
        <span className={styles.title}>Attention Inbox</span>
        <span className={styles.subtitle}>
          {waiting.length} waiting {waiting.length === 1 ? 'session' : 'sessions'}
        </span>
        <label className={styles.launchToggle}>
          <input
            type="checkbox"
            checked={attentionInboxOpenOnLaunch}
            onChange={(e) => setAttentionInboxOpenOnLaunch(e.target.checked)}
          />
          Show this when ShibaTerm opens
        </label>
      </div>

      {waiting.length === 0 ? (
        <div className={styles.empty}>Nothing waiting</div>
      ) : (
        <ol className={styles.list} role="list" aria-label="Waiting sessions, oldest first">
          {waiting.map((session, index) => {
            const project = projectById.get(session.project_id);
            const projectName = project?.name ?? 'Unknown';
            const stateEnteredMs = resolveStateEnteredMs(session, stateEnteredAt);
            return (
              <li key={session.id} className={styles.rowWrap} role="listitem">
                <button
                  type="button"
                  className={styles.row}
                  onClick={() => handleOpen(session)}
                  aria-label={`Resume waiting session: ${projectName} — ${session.tool}`}
                  {...roved.itemProps(index)}
                >
                  <span className={styles.projectName}>{projectName}</span>
                  <span className={styles.tool}>{toolDisplayName(session.tool)}</span>
                  <WaitTime sinceMs={stateEnteredMs} />
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

/** Ticking wait duration, isolated so the clock doesn't re-render the list. */
function WaitTime({ sinceMs }: { sinceMs: number }) {
  const now = useSecondsClock();
  return <span className={styles.waitTime}>waiting {formatTimeInState(now - sinceMs)}</span>;
}
