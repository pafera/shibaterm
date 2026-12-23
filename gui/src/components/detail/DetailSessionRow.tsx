import React from 'react';
import { Session } from '../../types';
import { timeAgo } from '../../lib/time';
import { toolDisplayName } from '../../lib/tool';
import { autoAcceptGrant } from '../../lib/autoAccept';
import styles from '../DetailPanel.module.css';

interface DetailSessionRowProps {
  session: Session;
  variant: 'active' | 'ended';
  isArmed: boolean;
  onRowClick: (sessionId: number) => void;
  onIconClick: (sessionId: number) => void;
  /** Resume this one session with auto-accept, leaving the project setting alone. */
  onAutoAcceptClick: (sessionId: number) => void;
}

// Memoised so arming a different row doesn't redraw every row; parent-stabilised
// callbacks take the session id at call time, so one closure serves all rows.
const DetailSessionRow = React.memo(function DetailSessionRow({
  session,
  variant,
  isArmed,
  onRowClick,
  onIconClick,
  onAutoAcceptClick,
}: DetailSessionRowProps) {
  // Only makes sense for a non-running session (a live process's flags are fixed) with an auto-accept mechanism.
  const grant = autoAcceptGrant(session.tool);
  const showAutoAccept = variant === 'ended' && grant !== null;
  const label = `${toolDisplayName(session.tool)} — ${timeAgo(session.started_at)}`;

  return (
    <div className={styles.sessionRow} role="listitem">
      <button
        type="button"
        className={styles.sessionBody}
        onClick={() => onRowClick(session.id)}
        aria-label={`Resume session: ${session.tool}`}
      >
        {variant === 'active' ? (
          <>
            <span
              className={styles.sessionActiveDot}
              data-status={session.status}
              aria-label={`Status: ${session.status}`}
            >
              ●
            </span>{' '}
            <span className={styles.sessionLabel}>{label}</span>
            {session.title && <div className={styles.sessionTitle}>{session.title}</div>}
          </>
        ) : (
          <>
            <div className={styles.sessionEndedLine}>○ {label}</div>
            {session.title && <div className={styles.sessionTitleEnded}>{session.title}</div>}
          </>
        )}
      </button>

      {/* Beside delete, not in project Settings: "just this session" is a launch property, not a project one. */}
      {showAutoAccept && !isArmed && (
        <button
          type="button"
          className={styles.autoAcceptAction}
          title={`Resume this session only with ${grant.text}`}
          onClick={() => onAutoAcceptClick(session.id)}
          aria-label={`Resume with auto accept, this session only: ${session.tool}`}
        >
          ⚡
        </button>
      )}

      {isArmed ? (
        <button
          type="button"
          className={styles.armedDelete}
          title="Click to confirm delete"
          onClick={() => onIconClick(session.id)}
          aria-label={`Confirm delete session: ${session.tool}`}
        >
          ×
        </button>
      ) : (
        <button
          type="button"
          className={styles.rowAction}
          title="Delete session"
          onClick={() => onIconClick(session.id)}
          aria-label={`Delete session: ${session.tool}`}
        >
          ×
        </button>
      )}
    </div>
  );
});

export default DetailSessionRow;
