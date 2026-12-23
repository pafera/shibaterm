import { describe, it, expect } from 'vitest';
import { formatStepDuration, withDurations } from './sessionTimeline';
import type { SessionEvent } from '../types';

const event = (kind: string, at: string, detail: string | null = null): SessionEvent => ({
  kind,
  detail,
  at,
});

describe('formatStepDuration', () => {
  it('reports a single coarse unit rather than two', () => {
    // The opposite trade from `timeAgo`: a session list is scanned for recency
    // and wants two units, while a duration on a timeline is read as a rough
    // magnitude and the seconds are noise past a minute.
    expect(formatStepDuration('2026-08-01T00:00:00Z', '2026-08-01T00:00:42Z')).toBe('42s');
    expect(formatStepDuration('2026-08-01T00:00:00Z', '2026-08-01T00:03:20Z')).toBe('3m');
    expect(formatStepDuration('2026-08-01T00:00:00Z', '2026-08-01T02:05:00Z')).toBe('2h');
    expect(formatStepDuration('2026-08-01T00:00:00Z', '2026-08-03T00:00:00Z')).toBe('2d');
  });

  it('never reports a negative duration', () => {
    // Clock adjustments and a database written on another machine both produce
    // out-of-order timestamps, and "-3m" beside an event reads as a bug.
    expect(formatStepDuration('2026-08-01T00:05:00Z', '2026-08-01T00:00:00Z')).toBe('0s');
  });

  it('declines to invent a duration from an unparseable timestamp', () => {
    expect(formatStepDuration('not a date', '2026-08-01T00:00:00Z')).toBeNull();
    expect(formatStepDuration('2026-08-01T00:00:00Z', 'not a date')).toBeNull();
  });
});

describe('withDurations', () => {
  it('measures each step against the one that followed it', () => {
    const rows = withDurations([
      event('active', '2026-08-01T00:00:00Z'),
      event('waiting', '2026-08-01T00:02:00Z'),
    ]);
    expect(rows[0].duration).toBe('2m');
  });

  it('leaves the last step without a duration', () => {
    // Measuring the final step against "now" would make a finished session's
    // last row grow on every re-render — a number that changes while
    // describing something that has stopped.
    const rows = withDurations([event('active', '2026-08-01T00:00:00Z')]);
    expect(rows[0].duration).toBeNull();
  });

  it('handles an empty history', () => {
    expect(withDurations([])).toEqual([]);
  });
});
