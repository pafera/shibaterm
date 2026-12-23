import { describe, it, expect } from 'vitest';
import {
  axisTickIndices,
  describeFirstResponse,
  formatDayLabel,
  projectWeekSeries,
  sharedPeak,
  topProjects,
  trendsAreEmpty,
  weekColumns,
} from './trends';
import type { ActivityTrends, ProjectWeekUsage } from '../types';

const cell = (overrides: Partial<ProjectWeekUsage> = {}): ProjectWeekUsage => ({
  project_id: 1,
  name: 'alpha',
  week_start: '2026-06-15',
  sessions: 1,
  usage: { input: 0, output: 0, cached: 0, cache_write: 0 },
  cost: { usd: 0, unpriced_sessions: 0, unmeasured_sessions: 0, long_context_sessions: 0 },
  ...overrides,
});

describe('trendsAreEmpty', () => {
  const base = { sessions: 3 } as ActivityTrends;
  it('is true for a null fetch and for a window with no sessions', () => {
    expect(trendsAreEmpty(null)).toBe(true);
    expect(trendsAreEmpty({ ...base, sessions: 0 })).toBe(true);
    expect(trendsAreEmpty(base)).toBe(false);
  });
});

describe('formatDayLabel', () => {
  it('reads the key as UTC so a local date is not shifted twice', () => {
    // The backend already bucketed with this renderer's offset, so the string
    // is a local calendar date. Parsing it in the local zone would move it
    // again and label the bar with the wrong day.
    expect(formatDayLabel('2026-06-15')).toBe('Jun 15');
  });

  it('falls back to the raw key rather than rendering Invalid Date', () => {
    expect(formatDayLabel('not-a-date')).toBe('not-a-date');
  });
});

describe('axisTickIndices', () => {
  it('labels every bar when they fit', () => {
    expect(axisTickIndices(4, 7)).toEqual([0, 1, 2, 3]);
  });

  it('always pins the first and last', () => {
    const ticks = axisTickIndices(90, 7);
    expect(ticks[0]).toBe(0);
    expect(ticks[ticks.length - 1]).toBe(89);
    expect(ticks.length).toBeLessThanOrEqual(7);
  });

  it('spaces the interior ticks evenly and never repeats one', () => {
    const ticks = axisTickIndices(31, 5);
    expect(ticks).toEqual([...new Set(ticks)]);
    expect(ticks).toEqual([...ticks].sort((a, b) => a - b));
  });

  it('has nothing to label for an empty series', () => {
    expect(axisTickIndices(0, 7)).toEqual([]);
  });
});

describe('weekColumns', () => {
  it('dedupes and sorts oldest first', () => {
    const columns = weekColumns([
      cell({ week_start: '2026-06-22' }),
      cell({ week_start: '2026-06-15' }),
      cell({ week_start: '2026-06-22', project_id: 2 }),
    ]);
    expect(columns).toEqual(['2026-06-15', '2026-06-22']);
  });
});

describe('projectWeekSeries', () => {
  const columns = ['2026-06-15', '2026-06-22'];

  it('zero-fills a project that was quiet for a week', () => {
    // The backend sends this sparse on purpose; a chart needs a cell per column
    // or its rows fall out of step with the axis.
    const rows = projectWeekSeries([cell({ week_start: '2026-06-22', sessions: 4 })], columns);
    expect(rows).toHaveLength(1);
    expect(rows[0].cells.map((c) => c.sessions)).toEqual([0, 4]);
    expect(rows[0].cells.map((c) => c.week_start)).toEqual(columns);
  });

  it('orders rows by spend, then sessions, then name', () => {
    const rows = projectWeekSeries(
      [
        cell({ project_id: 1, name: 'cheap', sessions: 9 }),
        cell({
          project_id: 2,
          name: 'pricey',
          sessions: 1,
          cost: { usd: 12, unpriced_sessions: 0, unmeasured_sessions: 0, long_context_sessions: 0 },
        }),
      ],
      columns,
    );
    expect(rows.map((r) => r.name)).toEqual(['pricey', 'cheap']);
  });

  it('breaks a total tie on name so the order does not depend on the backend', () => {
    const rows = projectWeekSeries(
      [
        cell({ project_id: 2, name: 'beta', sessions: 1 }),
        cell({ project_id: 1, name: 'alpha', sessions: 1 }),
      ],
      columns,
    );
    expect(rows.map((r) => r.name)).toEqual(['alpha', 'beta']);
  });

  it('accumulates a project across the weeks it appears in', () => {
    const rows = projectWeekSeries(
      [
        cell({ week_start: '2026-06-15', sessions: 2 }),
        cell({ week_start: '2026-06-22', sessions: 3 }),
      ],
      columns,
    );
    expect(rows[0].totalSessions).toBe(5);
  });

  it('drops a cell outside the column list rather than lengthening the row', () => {
    // A row longer than the axis silently mis-aligns every bar after the extra
    // one, which is invisible in a chart.
    const rows = projectWeekSeries([cell({ week_start: '2026-05-04', sessions: 7 })], columns);
    expect(rows[0].cells).toHaveLength(columns.length);
    expect(rows[0].cells.every((c) => c.sessions === 0)).toBe(true);
    expect(rows[0].totalSessions).toBe(7);
  });
});

describe('sharedPeak', () => {
  it('is the largest cell anywhere, not per row', () => {
    // Rows scaled to their own maxima all look equally busy — the one thing a
    // reader comparing projects must not be told.
    const rows = projectWeekSeries(
      [
        cell({ project_id: 1, name: 'a', week_start: '2026-06-15', sessions: 2 }),
        cell({ project_id: 2, name: 'b', week_start: '2026-06-22', sessions: 9 }),
      ],
      ['2026-06-15', '2026-06-22'],
    );
    expect(sharedPeak(rows, (c) => c.sessions)).toBe(9);
  });

  it('is zero when every cell is', () => {
    expect(sharedPeak([], (c) => c.sessions)).toBe(0);
  });
});

describe('topProjects', () => {
  it('reports what it left out', () => {
    const rows = projectWeekSeries(
      Array.from({ length: 9 }, (_, i) => cell({ project_id: i, name: `p${i}`, sessions: 9 - i })),
      ['2026-06-15'],
    );
    const { shown, hidden } = topProjects(rows, 6);
    expect(shown).toHaveLength(6);
    expect(hidden).toBe(3);
  });

  it('reports nothing hidden when everything fits', () => {
    expect(topProjects([], 6)).toEqual({ shown: [], hidden: 0 });
  });
});

describe('describeFirstResponse', () => {
  it('says nothing at all for a window that measured nothing', () => {
    expect(describeFirstResponse(null)).toBeNull();
    expect(
      describeFirstResponse({
        samples: 0,
        median_secs: null,
        p90_secs: null,
        unmeasured_sessions: 0,
      }),
    ).toBeNull();
  });

  it('says "not measured" rather than a zero when no session recorded a turn', () => {
    // Only tools with an authoritative state source write the transitions this
    // reads. A zero here would read as an instant reply.
    const line = describeFirstResponse({
      samples: 0,
      median_secs: null,
      p90_secs: null,
      unmeasured_sessions: 4,
    });
    expect(line?.value).toBe('not measured');
    expect(line?.caveat).toContain('4 sessions');
  });

  it('carries the sample count as a caveat when part of the window is unmeasured', () => {
    const line = describeFirstResponse({
      samples: 3,
      median_secs: 125,
      p90_secs: 600,
      unmeasured_sessions: 37,
    });
    expect(line?.value).toContain('2m 5s');
    expect(line?.value).toContain('10m');
    expect(line?.caveat).toBe('median of 3; 37 sessions recorded no turn boundary');
  });

  it('still names the sample size when everything was measurable', () => {
    const line = describeFirstResponse({
      samples: 8,
      median_secs: 60,
      p90_secs: null,
      unmeasured_sessions: 0,
    });
    expect(line?.value).toBe('1m');
    expect(line?.caveat).toBe('median of 8 sessions');
  });
});
