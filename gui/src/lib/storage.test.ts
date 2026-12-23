import { describe, it, expect } from 'vitest';
import { daysSince, formatBytes, historySpanLabel, purgeSummaryLabel } from './storage';
import type { StorageStats } from '../types';

const NOW = new Date('2026-07-27T12:00:00Z');

function stats(oldest: string | null): StorageStats {
  return {
    database_bytes: 0,
    transcript_bytes: 0,
    transcript_count: 0,
    log_bytes: 0,
    log_count: 0,
    session_count: 0,
    project_count: 0,
    sample_count: 0,
    oldest_session_at: oldest,
    session_history_limit: 1000,
    response_usage_count: 0,
  };
}

describe('formatBytes', () => {
  it('leaves byte counts whole', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
  });

  // Decimal, not binary: these figures sit next to what Finder reports for the
  // same directory, and 1024-based numbers would disagree with it.
  it('steps units at 1000, not 1024', () => {
    expect(formatBytes(1000)).toBe('1 KB');
    expect(formatBytes(1_500_000)).toBe('1.5 MB');
    expect(formatBytes(2_000_000_000)).toBe('2 GB');
  });

  it('keeps one decimal below 10 and drops it above', () => {
    expect(formatBytes(1_900_000)).toBe('1.9 MB');
    expect(formatBytes(18_400_000)).toBe('18 MB');
  });

  it('treats nonsense as zero rather than rendering NaN', () => {
    expect(formatBytes(Number.NaN)).toBe('0 B');
    expect(formatBytes(-5)).toBe('0 B');
  });
});

describe('daysSince', () => {
  it('floors to whole days', () => {
    expect(daysSince('2026-07-20T12:00:00Z', NOW)).toBe(7);
    expect(daysSince('2026-07-27T00:00:01Z', NOW)).toBe(0);
  });

  it('never reports a negative age for a future timestamp', () => {
    expect(daysSince('2027-01-01T00:00:00Z', NOW)).toBe(0);
  });

  it('reads an unparseable timestamp as zero rather than NaN', () => {
    expect(daysSince('not a date', NOW)).toBe(0);
  });
});

describe('historySpanLabel', () => {
  it('says nothing when there are no sessions', () => {
    expect(historySpanLabel(stats(null), NOW)).toBeNull();
  });

  it('reports how far back the history goes', () => {
    expect(historySpanLabel(stats('2026-04-28T12:00:00Z'), NOW)).toBe('History goes back 90 days.');
  });

  it('singularises one day', () => {
    expect(historySpanLabel(stats('2026-07-26T12:00:00Z'), NOW)).toBe('History goes back 1 day.');
  });

  it('has a form for a history that starts today', () => {
    expect(historySpanLabel(stats('2026-07-27T09:00:00Z'), NOW)).toBe('History starts today.');
  });
});

describe('purgeSummaryLabel', () => {
  // The point of previewing an empty purge is to learn there is nothing to do,
  // which "0 sessions and 0 transcripts (0 B)" states far less clearly.
  it('says so plainly when nothing matches', () => {
    expect(
      purgeSummaryLabel({ sessions: 0, transcripts: 0, transcript_bytes: 0, response_usage: 0 }),
    ).toBe('Nothing is older than that.');
  });

  it('counts sessions and transcripts with their size', () => {
    expect(
      purgeSummaryLabel({
        sessions: 412,
        transcripts: 87,
        transcript_bytes: 4_200_000,
        response_usage: 0,
      }),
    ).toBe('412 sessions and 87 transcripts (4.2 MB)');
  });

  it('singularises one of each', () => {
    expect(
      purgeSummaryLabel({ sessions: 1, transcripts: 1, transcript_bytes: 900, response_usage: 0 }),
    ).toBe('1 session and 1 transcript (900 B)');
  });

  // Sessions without stored output are the common case for imported history,
  // so "(0 B)" would be the number most users see and the least informative.
  it('omits the size when no transcripts are involved', () => {
    expect(
      purgeSummaryLabel({ sessions: 30, transcripts: 0, transcript_bytes: 0, response_usage: 0 }),
    ).toBe('30 sessions, no stored transcripts.');
  });
});
