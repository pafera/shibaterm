import type { PurgeSummary, StorageStats } from '../types';

/**
 * Presentation helpers for the Settings → Storage section. These numbers feed
 * a destructive, irreversible decision, so they're formatted to be read, not
 * exact: a user deciding whether to purge a year of history needs "18.4 MB",
 * not 19,304,551 bytes.
 */

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const;

/**
 * Human-readable byte count, in decimal units. Decimal (1000), not binary
 * (1024): these figures sit next to what Finder and `du -h` report for the
 * same directory, and disagreeing with the OS by 5% would make the panel look
 * wrong. Sub-10 values keep one decimal — 1 MB vs 1.9 MB is "ignore this" vs
 * "look at this".
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < UNITS.length - 1) {
    value /= 1000;
    unit += 1;
  }
  const rounded = unit === 0 || value >= 10 ? Math.round(value) : Math.round(value * 10) / 10;
  return `${rounded} ${UNITS[unit]}`;
}

/** Whole days between `iso` and `now`, floored at 0. */
export function daysSince(iso: string, now: Date): number {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return 0;
  return Math.max(0, Math.floor((now.getTime() - then) / 86_400_000));
}

/**
 * One line describing how far back the history runs, or null when there is
 * none. Shown beside the retention control: "older than 90 days" isn't a
 * decision anyone can make without knowing whether the history reaches 90.
 */
export function historySpanLabel(stats: StorageStats, now: Date): string | null {
  if (stats.oldest_session_at === null) return null;
  const days = daysSince(stats.oldest_session_at, now);
  if (days < 1) return 'History starts today.';
  return `History goes back ${days} day${days === 1 ? '' : 's'}.`;
}

/**
 * Sentence describing what a purge would remove. Reused verbatim for the
 * preview, confirmation, and result, so the user never matches up three
 * differently-worded counts. Zero is spelled out, not "0 sessions" — the
 * point of previewing an empty purge is learning there's nothing to do.
 */
export function purgeSummaryLabel(summary: PurgeSummary): string {
  if (summary.sessions === 0) return 'Nothing is older than that.';
  const sessions = `${summary.sessions} session${summary.sessions === 1 ? '' : 's'}`;
  if (summary.transcripts === 0) return `${sessions}, no stored transcripts.`;
  const transcripts = `${summary.transcripts} transcript${summary.transcripts === 1 ? '' : 's'}`;
  return `${sessions} and ${transcripts} (${formatBytes(summary.transcript_bytes)})`;
}
