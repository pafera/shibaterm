import { describe, it, expect } from 'vitest';
import {
  addElapsedToState,
  formatDuration,
  formatOptionalDuration,
  formatWeekLabel,
  metricsAreEmpty,
  sessionElapsedSecs,
  weekBarHeights,
} from './metrics';
import type { Session, SessionMetrics } from '../types';

const session = (overrides: Partial<Session> = {}): Session => ({
  id: 1,
  project_id: 1,
  tool: 'claude-code',
  pane_id: null,
  pid: null,
  cwd: '/x',
  bg_color: null,
  started_at: '2026-07-27T10:00:00Z',
  ended_at: null,
  status: 'active',
  external_id: null,
  title: null,
  exit_code: null,
  tab_position: null,
  auto_accept: false,
  input_tokens: 0,
  output_tokens: 0,
  cached_tokens: 0,
  cache_write_tokens: 0,
  subagent_tokens: 0,
  model: null,
  git_branch: null,
  git_head_start: null,
  parent_session_id: null,
  remote_host: null,
  fan_out_group: null,
  tags: null,
  transcript_missing: false,
  pending_approval: null,
  ...overrides,
});

describe('formatDuration', () => {
  it('coarsens as the duration grows, never showing three units', () => {
    expect(formatDuration(0)).toBe('0s');
    expect(formatDuration(45)).toBe('45s');
    expect(formatDuration(60)).toBe('1m');
    expect(formatDuration(200)).toBe('3m 20s');
    expect(formatDuration(3600)).toBe('1h');
    expect(formatDuration(8049)).toBe('2h 14m');
  });

  it('clamps negatives rather than rendering a minus sign', () => {
    // Clock skew between started_at and ended_at is real; "-3s" in the UI is not.
    expect(formatDuration(-3)).toBe('0s');
  });

  it('renders a missing value as a dash', () => {
    expect(formatOptionalDuration(null)).toBe('—');
    expect(formatOptionalDuration(90)).toBe('1m 30s');
  });
});

describe('sessionElapsedSecs', () => {
  const now = Date.parse('2026-07-27T11:00:00Z');

  it('measures a live session to now', () => {
    expect(sessionElapsedSecs(session(), now)).toBe(3600);
  });

  it('measures a finished session to its end, not to now', () => {
    const s = session({ ended_at: '2026-07-27T10:30:00Z' });
    expect(sessionElapsedSecs(s, now)).toBe(1800);
  });

  it('returns null for timestamps it cannot parse', () => {
    expect(sessionElapsedSecs(session({ started_at: 'not a date' }), now)).toBeNull();
    expect(sessionElapsedSecs(session({ ended_at: 'not a date' }), now)).toBeNull();
  });
});

describe('addElapsedToState', () => {
  it('accumulates time into the bucket of the status being left', () => {
    const after = addElapsedToState({}, 'active', 1000, 4000);
    expect(after).toEqual({ active: 3000 });
    expect(addElapsedToState(after, 'waiting', 4000, 9000)).toEqual({
      active: 3000,
      waiting: 5000,
    });
  });

  it('adds to an existing bucket rather than replacing it', () => {
    expect(addElapsedToState({ active: 500 }, 'active', 0, 100)).toEqual({ active: 600 });
  });

  it('leaves the totals alone when the prior interval is unknown', () => {
    // A session whose first observed transition arrives with no stamp has no
    // measurable prior interval — inventing one would credit it the app uptime.
    expect(addElapsedToState({ active: 10 }, 'active', undefined, 5000)).toEqual({ active: 10 });
    expect(addElapsedToState({ active: 10 }, undefined, 1000, 5000)).toEqual({ active: 10 });
  });

  it('does not mutate the input', () => {
    const prev = { active: 1 };
    addElapsedToState(prev, 'active', 0, 100);
    expect(prev).toEqual({ active: 1 });
  });
});

describe('weekBarHeights', () => {
  const weeks = (counts: number[]) =>
    counts.map((sessions, i) => ({ week_start: `2026-06-0${i + 1}`, sessions }));

  it('scales to the busiest week', () => {
    expect(weekBarHeights(weeks([0, 5, 10]), 40)).toEqual([0, 20, 40]);
  });

  it('gives a non-empty week a visible floor, and an empty week nothing', () => {
    // One session in a 100-session window would otherwise round to zero and be
    // indistinguishable from a week with no sessions at all.
    const [empty, tiny] = weekBarHeights(weeks([0, 1]).concat(weeks([100])[0]), 40, 3);
    expect(empty).toBe(0);
    expect(tiny).toBeGreaterThanOrEqual(3);
  });

  it('renders a flat zero series rather than dividing by zero', () => {
    expect(weekBarHeights(weeks([0, 0]), 40)).toEqual([0, 0]);
  });
});

describe('formatWeekLabel', () => {
  it('formats a week key as a short date in UTC', () => {
    // UTC-pinned so the label matches the week key the backend computed, not
    // the viewer's local shift of it.
    expect(formatWeekLabel('2026-07-27')).toBe('Jul 27');
  });

  it('falls back to the raw key when it is not a date', () => {
    expect(formatWeekLabel('nonsense')).toBe('nonsense');
  });
});

describe('metricsAreEmpty', () => {
  const empty: SessionMetrics = {
    total: 0,
    live: 0,
    ended: 0,
    crashed: 0,
    avg_duration_secs: null,
    total_duration_secs: 0,
    by_tool: [],
    by_week: [],
    usage: { input: 0, output: 0, cached: 0, cache_write: 0 },
    cost: { usd: 0, unpriced_sessions: 0, unmeasured_sessions: 0, long_context_sessions: 0 },
  };

  it('treats a missing or zero-session payload as nothing to show', () => {
    expect(metricsAreEmpty(null)).toBe(true);
    expect(metricsAreEmpty(empty)).toBe(true);
    expect(metricsAreEmpty({ ...empty, total: 1 })).toBe(false);
  });
});
