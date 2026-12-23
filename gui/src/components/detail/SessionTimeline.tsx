import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import type { SessionEvent } from '../../types';
import { withDurations } from '../../lib/sessionTimeline';
import styles from '../DetailPanel.module.css';
import Placeholder from '../Placeholder';

/**
 * What a session did, against time — renders `session_events`, the per-tick
 * transitions other panel figures only aggregate into a start/end.
 *
 * Deliberately a list, not a chart: "what was it doing, and for how long"
 * needs a labelled sequence, not a time axis where an overnight idle dwarfs ten minutes of work.
 */

/** How a recorded `kind` reads in the timeline. */
const LABELS: Record<string, string> = {
  active: 'Working',
  waiting: 'Waiting for you',
  ended: 'Ended',
  crashed: 'Crashed',
};

interface SessionTimelineProps {
  sessionId: number;
}

export default function SessionTimeline({ sessionId }: SessionTimelineProps) {
  const [events, setEvents] = useState<SessionEvent[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    setEvents(null);
    invoke<SessionEvent[]>('list_session_events', { sessionId })
      .then((rows) => {
        if (!cancelled) setEvents(rows);
      })
      .catch(() => {
        // Not worth a banner: the surrounding panel still answers everything it did before.
        if (!cancelled) setEvents([]);
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  // Distinguishes "not recorded" (pre-dates the events table) from "did nothing".
  if (events === null) return <Placeholder state="loading">Reading the timeline…</Placeholder>;
  if (events.length === 0) {
    return <Placeholder state="empty">No timeline recorded for this session.</Placeholder>;
  }

  const rows = withDurations(events);

  return (
    <section className={styles.timeline} aria-label="Session timeline">
      <h3 className={styles.timelineHeading}>Timeline</h3>
      <ol className={styles.timelineList}>
        {rows.map(({ event, duration }, i) => (
          <li key={`${event.at}-${i}`} className={styles.timelineRow} data-kind={event.kind}>
            <span className={styles.timelineLabel}>{LABELS[event.kind] ?? event.kind}</span>
            {event.detail && <span className={styles.timelineDetail}>{event.detail}</span>}
            {duration && <span className={styles.timelineDuration}>{duration}</span>}
          </li>
        ))}
      </ol>
    </section>
  );
}
