import type { Session, SessionMetrics, WeekActivity } from '../types';
import { formatShortDayUtc } from './intl';

/**
 * Session metrics helpers. Pure — aggregates come from the backend
 * (`get_session_metrics`); the only client-side measurement is the
 * time-in-state accumulator below, turning `stateEnteredAt` stamps into
 * per-status totals.
 */

/**
 * Human-readable duration, coarsening as it grows: seconds below a minute,
 * minutes and seconds below an hour, hours and minutes above. Never shows
 * three units — a session that ran "2h 14m 9s" is a session that ran 2h 14m.
 */
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  if (s < 3600) {
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return rem === 0 ? `${m}m` : `${m}m ${rem}s`;
  }
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

/** `formatDuration` for a value the backend may not have (nothing finished). */
export function formatOptionalDuration(seconds: number | null): string {
  return seconds === null ? '—' : formatDuration(seconds);
}

/**
 * How long a session has run: to `ended_at` once it is over, to `now` while it
 * is still going. Returns null when the timestamps don't parse, so a corrupt
 * row renders as "—" rather than "NaNs".
 */
export function sessionElapsedSecs(session: Session, now: number): number | null {
  const started = Date.parse(session.started_at);
  if (Number.isNaN(started)) return null;
  const ended = session.ended_at === null ? now : Date.parse(session.ended_at);
  if (Number.isNaN(ended)) return null;
  return Math.max(0, (ended - started) / 1000);
}

/** Milliseconds spent in each status, keyed by the status string. */
export type StateDurations = Record<string, number>;

/**
 * Add the time since `enteredAt` to `status`'s bucket. Called on every status
 * change with the status being *left*, turning transitions into "40m active,
 * 12m waiting". Returns `prev` unchanged when an input is missing — a
 * mid-flight first observation has no measurable prior interval.
 */
export function addElapsedToState(
  prev: StateDurations | undefined,
  status: string | undefined,
  enteredAt: number | undefined,
  now: number,
): StateDurations {
  const base = prev ?? {};
  if (status === undefined || enteredAt === undefined) return base;
  const elapsed = Math.max(0, now - enteredAt);
  if (elapsed === 0) return base;
  return { ...base, [status]: (base[status] ?? 0) + elapsed };
}

/**
 * The accumulated buckets plus the interval currently in progress, so a live
 * session's "active" number advances instead of sitting at whatever it was when
 * the last transition happened.
 */
export function stateDurationsWithCurrent(
  durations: StateDurations | undefined,
  status: string | undefined,
  enteredAt: number | undefined,
  now: number,
): StateDurations {
  return addElapsedToState(durations, status, enteredAt, now);
}

/**
 * Bar heights (px) for `values`, scaled against an explicit `peak`. A
 * non-zero value gets at least `minPx` so "one" and "none" stay visually
 * distinct; a zero stays a zero. `peak` is a parameter rather than
 * `Math.max(...values)` because small multiples must share one scale — rows
 * scaled to their own maxima all look equally busy.
 */
export function scaleBarsTo(values: number[], peak: number, maxPx: number, minPx = 2): number[] {
  if (peak <= 0) return values.map(() => 0);
  return values.map((v) => (v <= 0 ? 0 : Math.max(minPx, (v / peak) * maxPx)));
}

/** [`scaleBarsTo`] against the series' own maximum. */
export function scaleBars(values: number[], maxPx: number, minPx = 2): number[] {
  return scaleBarsTo(values, Math.max(0, ...values), maxPx, minPx);
}

/** Bar heights for the weekly activity series, scaled to the busiest week. */
export function weekBarHeights(weeks: WeekActivity[], maxPx: number, minPx = 2): number[] {
  return scaleBars(
    weeks.map((w) => w.sessions),
    maxPx,
    minPx,
  );
}

/** `2026-07-27` → `Jul 27`, for the weekly axis. Falls back to the raw key. */
export function formatWeekLabel(weekStart: string): string {
  const d = new Date(`${weekStart}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return weekStart;
  return formatShortDayUtc(d);
}

/** True when there is nothing worth rendering a metrics block for. */
export function metricsAreEmpty(metrics: SessionMetrics | null): boolean {
  return metrics === null || metrics.total === 0;
}
