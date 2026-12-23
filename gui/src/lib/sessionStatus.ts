import type { Session, SessionActivity, SessionStatus } from '../types';
import { formatDuration } from './metrics';

export interface StatusDot {
  char: string;
  color: string;
}

/**
 * Glyph + colour token for each session status this build understands.
 *
 * Status is conveyed by SHAPE as well as colour (● ◉ ○ ✕), so the sidebar stays
 * readable without colour vision. Keep that property when adding entries.
 */
const KNOWN_STATUS_DOTS: Record<string, StatusDot> = {
  active: { char: '●', color: 'var(--ui-accent-primary)' },
  waiting: { char: '◉', color: 'var(--ui-status-waiting)' },
  ended: { char: '○', color: 'var(--ui-status-inactive)' },
  crashed: { char: '✕', color: 'var(--ui-status-error)' },
  // Display-only: stored as `waiting` plus `pending_approval`. See `displayStatus`.
  approval: { char: '▲', color: 'var(--ui-status-approval)' },
};

/**
 * Neutral marker for a status this build doesn't recognise — a database
 * written by a newer version, reached through backup/restore. Deliberately
 * grey and a question mark: the alternatives are worse — `crashed` (the old
 * `_ => Crashed` parse) invents alarming information, hiding the row loses a
 * session the user owns.
 */
export const UNKNOWN_STATUS_DOT: StatusDot = {
  char: '?',
  color: 'var(--ui-text-muted)',
};

export function isKnownStatus(status: SessionStatus): boolean {
  return Object.prototype.hasOwnProperty.call(KNOWN_STATUS_DOTS, status);
}

/**
 * Glyph + colour for a status, never `undefined` — call sites index straight
 * into the result (`statusDot(s).color`), so a partial lookup would throw on
 * exactly the unknown-status rows this exists to handle.
 *
 * Goes through `isKnownStatus` rather than `KNOWN_STATUS_DOTS[status] ?? …`:
 * status is an open string from the backend, and `'__proto__'` /
 * `'constructor'` resolve to truthy inherited `Object.prototype` members, so
 * `??` would hand back an object with no `.char` or `.color`.
 */
export function statusDot(status: SessionStatus): StatusDot {
  return isKnownStatus(status) ? KNOWN_STATUS_DOTS[status] : UNKNOWN_STATUS_DOT;
}

/**
 * The status to render: `'approval'` for a session waiting on the user to
 * approve an action, its stored status otherwise. Never written back — the
 * stored status stays `waiting`, which is what older builds understand.
 */
export function displayStatus(
  session: Pick<Session, 'status' | 'pending_approval'>,
): SessionStatus {
  return session.status === 'waiting' && session.pending_approval ? 'approval' : session.status;
}

/**
 * Human-readable label, used for `aria-label` and tooltips so the glyph is not
 * the only carrier of meaning.
 */
export function statusLabel(status: SessionStatus): string {
  switch (status) {
    case 'active':
      return 'Active';
    case 'waiting':
      return 'Waiting for input';
    case 'approval':
      return 'Needs approval';
    case 'ended':
      return 'Ended';
    case 'crashed':
      return 'Crashed';
    default:
      return `Unknown status (${status})`;
  }
}

/**
 * Extra clause naming *why* an active or waiting status reads as it does —
 * the question support ends up walking someone through by hand otherwise.
 * `null` for a status with nothing left to add (`ended`/`crashed` carry no
 * `SessionActivity`/`pending_approval`/stuck signal to explain). Composed
 * entirely from state the sidebar and detail panel already fetch; no backend
 * addition. `stuckSince`/`now` are epoch ms, matching the domain store.
 */
export function explainStatus(
  session: Pick<Session, 'status' | 'pending_approval'>,
  activity: SessionActivity | undefined,
  stuckSince: number | undefined,
  now: number,
): string | null {
  if (stuckSince !== undefined) {
    return `no activity for ${formatDuration((now - stuckSince) / 1000)}, may be stuck`;
  }
  if (session.status === 'waiting' && session.pending_approval) {
    return `approve: ${session.pending_approval}`;
  }
  if (session.status !== 'active') return null;
  if (activity?.kind === 'running_tool' && activity.detail) return `running: ${activity.detail}`;
  return activity?.kind === 'thinking' ? 'thinking' : 'working';
}
