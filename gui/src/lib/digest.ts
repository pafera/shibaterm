import type { Digest, DigestProject, GitFileChange } from '../types';

/**
 * Pure logic behind the digest overlay: which ranges are offered, what a
 * range resolves to, and the numbers the view derives from a `Digest`.
 * Separated from the component since it's date arithmetic — the kind that
 * looks right and is off by a day at a month boundary.
 */

/** A range the user can pick, resolved against a clock rather than a constant. */
export interface DigestRange {
  id: DigestRangeId;
  label: string;
}

export type DigestRangeId = 'this-week' | 'last-week' | '30d' | '90d';

/**
 * The two readings of one window, in the order offered. Summary leads —
 * "what happened" is the question someone opening a digest has; Trends is
 * the "is that changing" follow-up.
 *
 * Declared here, not in `Digest.tsx`: a chord and a palette row pick the view
 * directly, and `stores/ui` can't import a lazily-loaded overlay without
 * pulling it into the launch bundle.
 */
export const DIGEST_VIEWS = [
  { id: 'summary', label: 'Summary' },
  { id: 'trends', label: 'Trends' },
] as const;

export type DigestView = (typeof DIGEST_VIEWS)[number]['id'];

/**
 * The offered ranges, in the order they appear. "This week" leads since the
 * digest is a weekly-review tool; "last week" is second — the one you write
 * up Monday morning, once it's finished.
 */
export const DIGEST_RANGES: DigestRange[] = [
  { id: 'this-week', label: 'This week' },
  { id: 'last-week', label: 'Last week' },
  { id: '30d', label: '30 days' },
  { id: '90d', label: '90 days' },
];

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Midnight local time at the start of the Monday of `date`'s week. Monday, not
 * Sunday, to agree with `SessionMetrics.by_week`'s keys — two "week"
 * definitions would put the digest and the sparkline a day out of step.
 */
export function startOfWeek(date: Date): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  // getDay(): 0 = Sunday. Sunday belongs to the week that began six days ago.
  const back = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - back);
  return d;
}

/**
 * The `[since, until]` a range id resolves to, as RFC3339 strings ready for
 * the backend.
 *
 * `now` is a parameter so boundary cases are testable and a panel left open
 * overnight recomputes at fetch time, not mount time.
 */
export function resolveRange(id: DigestRangeId, now: Date): { since: string; until: string } {
  const thisMonday = startOfWeek(now);
  switch (id) {
    case 'this-week':
      return { since: thisMonday.toISOString(), until: now.toISOString() };
    case 'last-week': {
      const lastMonday = new Date(thisMonday.getTime() - 7 * DAY_MS);
      // Ends where this week begins, so the two ranges tile without overlapping.
      return { since: lastMonday.toISOString(), until: thisMonday.toISOString() };
    }
    case '30d':
      return {
        since: new Date(now.getTime() - 30 * DAY_MS).toISOString(),
        until: now.toISOString(),
      };
    case '90d':
      return {
        since: new Date(now.getTime() - 90 * DAY_MS).toISOString(),
        until: now.toISOString(),
      };
  }
}

/** `2026-07-20 → 2026-07-27`, for the overlay subtitle. */
export function formatRangeLabel(since: string, until: string): string {
  return `${since.slice(0, 10)} → ${until.slice(0, 10)}`;
}

/** Filename a digest export is proposed under. */
export function digestExportFilename(since: string, until: string): string {
  const compact = (iso: string) => iso.slice(0, 10).replace(/-/g, '');
  return `shibaterm-digest-${compact(since)}-to-${compact(until)}.md`;
}

export function countCommits(digest: Digest): number {
  return digest.projects.reduce((n, p) => n + p.commits.length, 0);
}

export function countFiles(digest: Digest): number {
  return digest.projects.reduce((n, p) => n + p.files.length, 0);
}

/**
 * `+120 −8` across a project's files, or `null` when every file is binary.
 * Binary files carry `null` counts, not zeros (see `GitFileChange`) — a
 * project of nothing but images has no line total, distinct from a net of zero.
 */
export function lineTotals(files: GitFileChange[]): { added: number; removed: number } | null {
  let added = 0;
  let removed = 0;
  let counted = false;
  for (const f of files) {
    if (f.insertions !== null) {
      added += f.insertions;
      counted = true;
    }
    if (f.deletions !== null) {
      removed += f.deletions;
      counted = true;
    }
  }
  return counted ? { added, removed } : null;
}

/**
 * Nothing happened in this range. A digest with zero projects is empty; one
 * with projects isn't, even if every number is zero — "opened three sessions,
 * shipped nothing" is a finding, not the same as "was on holiday".
 */
export function digestIsEmpty(digest: Digest | null): boolean {
  return digest === null || digest.projects.length === 0;
}

/**
 * One-line summary of a project's session counts: `8 sessions · 1 crashed`.
 * Crashed/running counts appear only when non-zero, so the eye doesn't learn
 * to skip a position that always reads `· 0 crashed`.
 */
export function describeSessions(project: DigestProject): string {
  const parts = [`${project.sessions} session${project.sessions === 1 ? '' : 's'}`];
  if (project.crashed > 0) parts.push(`${project.crashed} crashed`);
  if (project.live > 0) parts.push(`${project.live} running`);
  return parts.join(' · ');
}
