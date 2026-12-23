// Pure, side-effect-free helpers for the Mission Control view. Kept separate
// from the component so the sorting and time-in-state formatting can be
// unit-tested in isolation. Nothing here touches React, the store, or Tauri.

import type { Session } from '../types';

/**
 * A new array of live sessions with `waiting` ahead of `active`, and within
 * each group ordered by project name (mirrors Sidebar's `activeSessions`
 * sort). Filters to `active`/`waiting` even if the caller forgot to. Input
 * is never mutated.
 */
export function sortLiveSessionsWaitingFirst(
  sessions: Session[],
  projectName: (projectId: number) => string,
): Session[] {
  // waiting sorts before active.
  const rank = (s: Session): number => (s.status === 'waiting' ? 0 : 1);
  return sessions
    .filter((s) => s.status === 'active' || s.status === 'waiting')
    .slice()
    .sort((a, b) => {
      const rankDiff = rank(a) - rank(b);
      if (rankDiff !== 0) return rankDiff;
      return projectName(a.project_id).localeCompare(projectName(b.project_id));
    });
}

/**
 * Epoch-ms timestamp a session entered its current state. Prefers the
 * recorded `stateEnteredAt[session.id]` stamp, else falls back to `started_at`.
 */
export function resolveStateEnteredMs(
  session: Session,
  stateEnteredAt: Record<number, number>,
): number {
  const stamp = stateEnteredAt[session.id];
  if (typeof stamp === 'number') return stamp;
  return new Date(session.started_at).getTime();
}

/**
 * Formats an elapsed duration (in ms) as a compact string WITHOUT an "ago"
 * suffix. Negative input is clamped to 0. Thresholds mirror DetailPanel's
 * `timeAgo`:
 *   - under 60s   -> `"5s"`
 *   - under 60m   -> `"2m 5s"`, or `"2m"` when the seconds remainder is 0
 *   - 60m and up  -> `"1h 4m"`
 */
export function formatTimeInState(elapsedMs: number): string {
  const ms = elapsedMs > 0 ? elapsedMs : 0;
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) {
    const secs = s % 60;
    return secs === 0 ? `${m}m` : `${m}m ${secs}s`;
  }
  const h = Math.floor(m / 60);
  const mins = m % 60;
  return `${h}h ${mins}m`;
}
