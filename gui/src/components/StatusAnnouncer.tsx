import { useEffect, useState } from 'react';
import { useDomainStore } from '../stores/domain';
import { subscribeToDomainEvents } from '../stores/domainEvents';
import { announcementFor } from '../lib/statusAnnounce';
import { indexById } from '../lib/byId';

/**
 * The `aria-live` region that speaks session status changes.
 *
 * Renders nothing visible. Mounted once at the app root, not per session: a
 * live region must exist in the DOM *before* text lands in it for AT to
 * notice, so one created at event time announces nothing.
 *
 * `polite`, never `assertive`: a session finishing is information, not an
 * emergency, and `assertive` would interrupt terminal output the user is
 * reading.
 *
 * Subscribes to the domain event, not the store: the event carries the
 * status being *left*, which no post-mutation store snapshot still has —
 * without it there's no way to tell a real transition from the backend
 * re-asserting the same status on its next scan.
 */
export default function StatusAnnouncer() {
  const [message, setMessage] = useState('');

  useEffect(
    () =>
      subscribeToDomainEvents((event) => {
        if (event.type !== 'session-status-changed') return;
        // Read at announce time, not a selector: must not re-render on every
        // session mutation, and the store is guaranteed post-mutation here.
        const state = useDomainStore.getState();
        const session = indexById(state.sessions).get(event.sessionId);
        const projectName =
          session === undefined
            ? undefined
            : indexById(state.projects).get(session.project_id)?.name;
        const announcement = announcementFor(session, projectName, event.status, event.previous);
        if (announcement === null) return;
        // Space suffix flips on repeats so an identical sentence twice in a
        // row is still a text change the live region reports.
        setMessage((prev) =>
          prev === announcement.text ? `${announcement.text} ` : announcement.text,
        );
      }),
    [],
  );

  return (
    <div
      // Both written: some AT keys off role, some off aria-live.
      role="status"
      aria-live="polite"
      aria-atomic="true"
      // Visually hidden, not `display: none` — a hidden region isn't
      // announced at all.
      style={{
        position: 'absolute',
        width: 1,
        height: 1,
        margin: -1,
        padding: 0,
        overflow: 'hidden',
        clip: 'rect(0 0 0 0)',
        whiteSpace: 'nowrap',
        border: 0,
      }}
    >
      {message}
    </div>
  );
}
