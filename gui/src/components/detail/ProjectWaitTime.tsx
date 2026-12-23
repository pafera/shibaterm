import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import type { StateDuration } from '../../types';
import { notifyError } from '../../lib/notifications';
import { formatDuration } from '../../lib/metrics';
import styles from '../SessionMetrics.module.css';

/**
 * How long this project's agent has spent waiting on the user versus
 * working, across the project's whole recorded history.
 *
 * Distinct from `SessionStats`' "Waiting on you" row: that one is measured
 * from state changes this app run and resets on restart; this reads the
 * durable `session_events` table (`db::trends::project_state_durations`),
 * the same pairing the aggregate trends chart runs over every project
 * blended together, scoped to just this one.
 */
export default function ProjectWaitTime({ projectId }: { projectId: number }) {
  const [byState, setByState] = useState<StateDuration[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    setByState(null);
    invoke<StateDuration[]>('get_project_wait_time', { projectId })
      .then((rows) => {
        if (!cancelled) setByState(rows);
      })
      .catch((err) => {
        if (!cancelled) notifyError('Failed to load wait time', err);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const waiting = byState?.find((s) => s.state === 'waiting')?.seconds ?? 0;
  const active = byState?.find((s) => s.state === 'active')?.seconds ?? 0;
  // Absent (still loading) and genuinely nothing recorded both render
  // nothing — this is a supplement to Activity above, not a section that
  // needs its own "no data yet" placeholder.
  if (waiting === 0 && active === 0) return null;

  return (
    <div
      className={styles.row}
      title="Measured across every session ever recorded for this project, from session_events."
    >
      <span className={styles.rowLabel}>Waited on you (all time)</span>
      <span className={styles.rowValue}>
        {formatDuration(waiting)}
        {active > 0 && ` of ${formatDuration(active + waiting)}`}
      </span>
    </div>
  );
}
