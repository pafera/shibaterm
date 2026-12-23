import type { Session } from '../types';

/**
 * Count live sessions running on remote hosts. A live session has a non-empty
 * remote_host and status other than `ended` or `crashed`, so work started there
 * is still in progress.
 */
export function countRemoteSessions(sessions: Session[]): number {
  return sessions.filter((s) => s.remote_host && s.status !== 'ended' && s.status !== 'crashed')
    .length;
}

/**
 * Format the remote session count as a readable label, or empty string if none.
 * Matches the shell count format: "1 session running on remote host" or
 * "N sessions running on remote hosts".
 */
export function formatRemoteSessionCount(count: number): string {
  if (count === 0) return '';
  if (count === 1) return '1 session running on remote host';
  return `${count} sessions running on remote hosts`;
}
