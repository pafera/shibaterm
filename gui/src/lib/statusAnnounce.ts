import type { Session, SessionStatus } from '../types';

/**
 * What a screen reader should hear on a session status change — and, more
 * importantly, when it should hear nothing. Pure, separated from the live
 * region that renders it: a region that speaks on every transition gets
 * switched off, which is worse than not having it.
 */

/**
 * Transitions worth interrupting a reader for. `active` is deliberately
 * excluded — it fires many times a minute during a long task and none of
 * those instants need action. `waiting` requests input; `ended`/`crashed`
 * end the thing being waited for.
 */
const ANNOUNCED: ReadonlySet<string> = new Set(['waiting', 'ended', 'crashed']);

/** How each announced status is spoken. */
function phraseFor(status: SessionStatus): string {
  switch (status) {
    case 'waiting':
      return 'is waiting for input';
    case 'ended':
      return 'has finished';
    case 'crashed':
      return 'has crashed';
    default:
      // Unreachable while ANNOUNCED gates the caller; neutral fallback rather
      // than a throw if a future status is added there but not here.
      return `is now ${status}`;
  }
}

export interface StatusAnnouncement {
  sessionId: number;
  text: string;
}

/**
 * The sentence for one transition, or null to pass in silence. `previous`
 * matters as much as `status`: the backend re-asserts status on every scan,
 * so without the inequality check a parked `waiting` session would be
 * re-announced every tick.
 */
export function announcementFor(
  session: Pick<Session, 'id' | 'tool'> | undefined,
  projectName: string | undefined,
  status: SessionStatus,
  previous: SessionStatus | undefined,
): StatusAnnouncement | null {
  if (session === undefined) return null;
  if (previous === undefined || previous === status) return null;
  if (!ANNOUNCED.has(status)) return null;
  // Project is how the user thinks of the session; tool disambiguates.
  // Missing project (possible mid-startup) falls back to tool alone.
  const subject =
    projectName === undefined ? `${session.tool} session` : `${projectName}, ${session.tool}`;
  return { sessionId: session.id, text: `${subject} ${phraseFor(status)}.` };
}
