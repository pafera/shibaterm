import type { Session } from '../types';
import { resolveStateEnteredMs } from './missionControl';

/**
 * Attention inbox: every waiting session across every project, oldest-waiting
 * first — the queue reading "what should I answer next" rather than Mission
 * Control's per-project waiting-first-then-active dashboard. Pure and
 * side-effect-free, like `missionControl.ts`, so ordering is unit-testable
 * without a store.
 */

/**
 * Waiting sessions sorted ascending by time-in-state (oldest wait first).
 * Filters to `waiting` regardless of caller input, same as
 * `sortLiveSessionsWaitingFirst`. Ties break by session id for a stable order.
 */
export function sortWaitingOldestFirst(
  sessions: Session[],
  stateEnteredAt: Record<number, number>,
): Session[] {
  return sessions
    .filter((s) => s.status === 'waiting')
    .slice()
    .sort((a, b) => {
      const diff =
        resolveStateEnteredMs(a, stateEnteredAt) - resolveStateEnteredMs(b, stateEnteredAt);
      return diff !== 0 ? diff : a.id - b.id;
    });
}

const LAUNCH_VIEW_STORAGE_KEY = 'shibaterm.attentionInbox.openOnLaunch';

/**
 * Whether the inbox should be the view shown when the app opens to no
 * selection, instead of Mission Control's default. `localStorage`, not
 * config: a display preference with no reason to travel in a settings
 * export, same reasoning as `recentActions.ts`.
 */
export function readOpenOnLaunch(): boolean {
  try {
    return window.localStorage.getItem(LAUNCH_VIEW_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function writeOpenOnLaunch(value: boolean): void {
  try {
    window.localStorage.setItem(LAUNCH_VIEW_STORAGE_KEY, value ? 'true' : 'false');
  } catch {
    // A session without persistence still gets the in-memory setting.
  }
}
