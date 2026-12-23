import { describe, expect, it } from 'vitest';
import {
  countCommits,
  countFiles,
  describeSessions,
  digestExportFilename,
  digestIsEmpty,
  formatRangeLabel,
  lineTotals,
  resolveRange,
  startOfWeek,
} from './digest';
import type { Digest, DigestProject } from '../types';

function project(over: Partial<DigestProject> = {}): DigestProject {
  return {
    project_id: 1,
    name: 'shibaterm',
    path: '/code/shibaterm',
    sessions: 3,
    ended: 3,
    crashed: 0,
    live: 0,
    total_duration_secs: 3600,
    tools: ['claude-code'],
    usage: { input: 0, output: 0, cached: 0, cache_write: 0 },
    cost: { usd: 0, unpriced_sessions: 0, unmeasured_sessions: 0, long_context_sessions: 0 },
    by_model: [],
    is_repo: true,
    commits: [],
    commits_truncated: false,
    files: [],
    files_truncated: false,
    ...over,
  };
}

function digest(projects: DigestProject[]): Digest {
  return {
    since: '2026-07-20T00:00:00.000Z',
    until: '2026-07-27T00:00:00.000Z',
    sessions: projects.reduce((n, p) => n + p.sessions, 0),
    crashed: 0,
    total_duration_secs: 0,
    billing_mode: 'api',
    usage: { input: 0, output: 0, cached: 0, cache_write: 0 },
    cost: { usd: 0, unpriced_sessions: 0, unmeasured_sessions: 0, long_context_sessions: 0 },
    projects,
  };
}

describe('startOfWeek', () => {
  it('walks back to the Monday of the given date’s week', () => {
    // 2026-07-24 is a Friday.
    expect(startOfWeek(new Date(2026, 6, 24)).getDate()).toBe(20);
  });

  it('treats Sunday as the end of the week that began six days earlier', () => {
    // The off-by-one this function exists for: 2026-07-26 is a Sunday, and a
    // naive `getDay()` subtraction would push it forward into the next week.
    const sunday = new Date(2026, 6, 26);
    expect(sunday.getDay()).toBe(0);
    expect(startOfWeek(sunday).getDate()).toBe(20);
  });

  it('is idempotent on a Monday', () => {
    const monday = new Date(2026, 6, 20);
    expect(startOfWeek(monday).getTime()).toBe(startOfWeek(startOfWeek(monday)).getTime());
  });

  it('crosses a month boundary rather than clamping inside it', () => {
    // 2026-07-01 is a Wednesday, so its week starts in June.
    const start = startOfWeek(new Date(2026, 6, 1));
    expect(start.getMonth()).toBe(5);
    expect(start.getDate()).toBe(29);
  });
});

describe('resolveRange', () => {
  const now = new Date(2026, 6, 24, 15, 30); // Friday afternoon

  it('starts this week at Monday midnight and ends at now', () => {
    const { since, until } = resolveRange('this-week', now);
    expect(new Date(since).getTime()).toBe(new Date(2026, 6, 20).getTime());
    expect(until).toBe(now.toISOString());
  });

  it('tiles last week against this week without overlapping', () => {
    const last = resolveRange('last-week', now);
    const current = resolveRange('this-week', now);
    expect(last.until).toBe(current.since);
    expect(new Date(last.since).getTime()).toBe(new Date(2026, 6, 13).getTime());
  });

  it('measures the rolling ranges back from now', () => {
    const { since, until } = resolveRange('30d', now);
    expect(until).toBe(now.toISOString());
    const days = (now.getTime() - new Date(since).getTime()) / 86_400_000;
    expect(days).toBe(30);
  });

  it('never returns a window that ends in the future', () => {
    for (const id of ['this-week', 'last-week', '30d', '90d'] as const) {
      const { since, until } = resolveRange(id, now);
      expect(new Date(until).getTime()).toBeLessThanOrEqual(now.getTime());
      expect(new Date(since).getTime()).toBeLessThan(new Date(until).getTime());
    }
  });
});

describe('formatRangeLabel', () => {
  it('renders both bounds as plain dates', () => {
    expect(formatRangeLabel('2026-07-20T00:00:00.000Z', '2026-07-27T12:00:00.000Z')).toBe(
      '2026-07-20 → 2026-07-27',
    );
  });
});

describe('digestExportFilename', () => {
  it('names the range it covers, matching the backend suggestion', () => {
    expect(digestExportFilename('2026-07-20T00:00:00.000Z', '2026-07-27T00:00:00.000Z')).toBe(
      'shibaterm-digest-20260720-to-20260727.md',
    );
  });
});

describe('counts', () => {
  it('sums commits and files across projects', () => {
    const commit = {
      sha: 'a'.repeat(40),
      short_sha: 'aaaaaaaa',
      subject: 's',
      author: 'a',
      timestamp: '2026-07-21T10:00:00Z',
    };
    const d = digest([
      project({ commits: [commit, commit], files: [{ path: 'a', insertions: 1, deletions: 0 }] }),
      project({ project_id: 2, commits: [commit], files: [] }),
    ]);
    expect(countCommits(d)).toBe(3);
    expect(countFiles(d)).toBe(1);
  });
});

describe('lineTotals', () => {
  it('sums insertions and deletions', () => {
    expect(
      lineTotals([
        { path: 'a', insertions: 10, deletions: 2 },
        { path: 'b', insertions: 5, deletions: 1 },
      ]),
    ).toEqual({ added: 15, removed: 3 });
  });

  it('reports nothing when every file is binary', () => {
    // Distinct from a net of zero: git gave no line count at all, and printing
    // "+0 −0" would claim the files were untouched.
    expect(lineTotals([{ path: 'icon.png', insertions: null, deletions: null }])).toBeNull();
  });

  it('counts the text files alongside binary ones', () => {
    expect(
      lineTotals([
        { path: 'icon.png', insertions: null, deletions: null },
        { path: 'a.ts', insertions: 4, deletions: 0 },
      ]),
    ).toEqual({ added: 4, removed: 0 });
  });

  it('reports nothing for an empty list', () => {
    expect(lineTotals([])).toBeNull();
  });
});

describe('digestIsEmpty', () => {
  it('is empty with no projects, and while still loading', () => {
    expect(digestIsEmpty(null)).toBe(true);
    expect(digestIsEmpty(digest([]))).toBe(true);
  });

  it('is not empty when a project did nothing but exist in the range', () => {
    // "You opened three sessions and shipped nothing" is a finding. Collapsing
    // it into the same empty state as "you were on holiday" would lose it.
    expect(digestIsEmpty(digest([project({ commits: [], files: [] })]))).toBe(false);
  });
});

describe('describeSessions', () => {
  it('omits the zero counts', () => {
    expect(describeSessions(project({ sessions: 8 }))).toBe('8 sessions');
  });

  it('singularises a lone session', () => {
    expect(describeSessions(project({ sessions: 1 }))).toBe('1 session');
  });

  it('names crashed and running counts when there are any', () => {
    expect(describeSessions(project({ sessions: 8, crashed: 1, live: 2 }))).toBe(
      '8 sessions · 1 crashed · 2 running',
    );
  });
});
