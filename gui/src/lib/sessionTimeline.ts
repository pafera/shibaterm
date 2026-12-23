import type { SessionEvent } from '../types';
import { formatDurationUnit } from './intl';

/**
 * The derived data behind the session timeline, as pure functions. Split
 * from the component for the reason `sidebarData.ts` states: a memo body
 * inside a component isn't testable.
 */

/**
 * Duration between two events, in the coarsest unit that's still
 * informative. One unit, unlike `timeAgo`'s two — a timeline step reads as
 * a rough magnitude, not a value scanned for recency. `null` when either
 * timestamp is unparseable — inventing a duration would put a confident
 * wrong number on screen.
 */
export function formatStepDuration(fromIso: string, toIso: string): string | null {
  const from = Date.parse(fromIso);
  const to = Date.parse(toIso);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  // Clamped at zero — clock adjustments and cross-machine databases produce
  // out-of-order timestamps, and "-3m" reads as a bug.
  const secs = Math.max(0, Math.round((to - from) / 1000));
  if (secs < 60) return formatDurationUnit(secs, 'second');
  if (secs < 3600) return formatDurationUnit(Math.round(secs / 60), 'minute');
  if (secs < 86400) return formatDurationUnit(Math.round(secs / 3600), 'hour');
  return formatDurationUnit(Math.round(secs / 86400), 'day');
}

/** One timeline row: the event, and how long it lasted. */
export interface TimelineStep {
  event: SessionEvent;
  /** `null` for the last step — see below. */
  duration: string | null;
}

/**
 * Pair each event with how long it lasted — the gap to the next one. The last
 * event has no successor and no duration; measuring against "now" would make
 * a finished session's final step grow on every re-render.
 */
export function withDurations(events: SessionEvent[]): TimelineStep[] {
  return events.map((event, i) => ({
    event,
    duration: i + 1 < events.length ? formatStepDuration(event.at, events[i + 1].at) : null,
  }));
}
