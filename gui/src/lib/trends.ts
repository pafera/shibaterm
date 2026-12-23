import type { ActivityTrends, FailureCounts, FirstResponse, ProjectWeekUsage } from '../types';
import { formatDuration } from './metrics';
import { formatShortDayUtc } from './intl';

/**
 * Pure logic behind the trends view: how the backend's three series become
 * chart shapes. Separate from the component since this is date/pivot
 * arithmetic — the backend's numbers are correct, this only rearranges.
 */

/** True when there is nothing worth drawing. */
export function trendsAreEmpty(trends: ActivityTrends | null): boolean {
  return trends === null || trends.sessions === 0;
}

/** Filename a trends export is proposed under. Mirrors `suggested_filename` in `commands::trends`. */
export function trendsExportFilename(since: string, until: string): string {
  const compact = (iso: string) => iso.slice(0, 10).replace(/-/g, '');
  return `shibaterm-trends-${compact(since)}-to-${compact(until)}.md`;
}

/**
 * `2026-07-27` → `Jul 27`, for a day or week axis. Falls back to the raw key.
 * Parsed as UTC: the string is already a local calendar date the backend
 * bucketed with our offset — parsing it local would shift it twice.
 */
export function formatDayLabel(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return day;
  return formatShortDayUtc(d);
}

/**
 * Indices of the bars that get an axis label, at most `max`, evenly spaced,
 * always including the first and last (the two a reader actually looks up).
 */
export function axisTickIndices(count: number, max: number): number[] {
  if (count <= 0) return [];
  if (count <= max) return Array.from({ length: count }, (_, i) => i);
  const step = (count - 1) / (max - 1);
  const ticks = new Set<number>();
  for (let i = 0; i < max; i += 1) ticks.add(Math.round(i * step));
  return [...ticks].sort((a, b) => a - b);
}

/** One project's spend across the weeks in view, aligned to a shared axis. */
export interface ProjectSeries {
  projectId: number;
  name: string;
  /** One entry per column in `weekColumns`, zero-filled where nothing ran. */
  cells: ProjectWeekUsage[];
  totalUsd: number;
  totalSessions: number;
}

/** The week keys present in `cells`, oldest first. */
export function weekColumns(cells: ProjectWeekUsage[]): string[] {
  return [...new Set(cells.map((c) => c.week_start))].sort();
}

/**
 * Pivot the backend's sparse (project, week) list into one dense row per
 * project, aligned to `columns` — a chart needs a cell per column to keep
 * rows in step; zero-filling client-side is cheaper than sending zeros.
 * Rows sort by spend, then sessions, then name, so an unpriced project
 * still ranks above an idle one.
 */
export function projectWeekSeries(cells: ProjectWeekUsage[], columns: string[]): ProjectSeries[] {
  const rows = new Map<number, ProjectSeries>();
  for (const cell of cells) {
    let row = rows.get(cell.project_id);
    if (row === undefined) {
      row = {
        projectId: cell.project_id,
        name: cell.name,
        cells: columns.map((week) => emptyCell(cell.project_id, cell.name, week)),
        totalUsd: 0,
        totalSessions: 0,
      };
      rows.set(cell.project_id, row);
    }
    const at = columns.indexOf(cell.week_start);
    // Drop cells outside `columns` — rows must stay the axis's length.
    if (at !== -1) row.cells[at] = cell;
    row.totalUsd += cell.cost.usd;
    row.totalSessions += cell.sessions;
  }
  return [...rows.values()].sort(
    (a, b) =>
      b.totalUsd - a.totalUsd || b.totalSessions - a.totalSessions || a.name.localeCompare(b.name),
  );
}

function emptyCell(projectId: number, name: string, week: string): ProjectWeekUsage {
  return {
    project_id: projectId,
    name,
    week_start: week,
    sessions: 0,
    usage: { input: 0, output: 0, cached: 0, cache_write: 0 },
    cost: { usd: 0, unpriced_sessions: 0, unmeasured_sessions: 0, long_context_sessions: 0 },
  };
}

/**
 * The busiest single cell across every row — the shared scale for all of them.
 * Scaling row-by-row would make every project look equally expensive.
 */
export function sharedPeak(rows: ProjectSeries[], of: (cell: ProjectWeekUsage) => number): number {
  let peak = 0;
  for (const row of rows) for (const cell of row.cells) peak = Math.max(peak, of(cell));
  return peak;
}

/**
 * The rows worth drawing, plus a count of what was left out — stated rather
 * than silently cut, so a panel showing 6 of 19 projects doesn't read as all.
 */
export function topProjects(
  rows: ProjectSeries[],
  limit: number,
): { shown: ProjectSeries[]; hidden: number } {
  return { shown: rows.slice(0, limit), hidden: Math.max(0, rows.length - limit) };
}

/**
 * The failure-rate line, or `null` when nothing in the window had a known
 * outcome. Rate is `failed / (ok + failed)` — `unmeasured` sessions are in
 * neither term, same reason `describeFirstResponse` excludes them from its
 * median: a tool that never reports an exit code is not evidence of success.
 */
export function describeFailureRate(
  counts: FailureCounts | undefined | null,
): { value: string; caveat: string | null } | null {
  if (!counts) return null;
  const known = counts.ok + counts.failed;
  if (known === 0 && counts.unmeasured === 0) return null;
  if (known === 0) {
    return {
      value: 'not measured',
      caveat: `${counts.unmeasured} session${counts.unmeasured === 1 ? '' : 's'} reported no exit code`,
    };
  }
  const rate = Math.round((counts.failed / known) * 100);
  return {
    value: `${rate}%`,
    caveat:
      counts.unmeasured > 0
        ? `${counts.failed} of ${known} sessions; ${counts.unmeasured} reported no exit code`
        : `${counts.failed} of ${known} sessions`,
  };
}

/**
 * "N ok / M failed" for sessions that ran with auto-accept on, or `null` when
 * none did — the number that says how far to trust the mode.
 */
export function describeAutoAcceptOutcomes(
  counts: FailureCounts | undefined | null,
): string | null {
  if (!counts || counts.ok + counts.failed === 0) return null;
  return `${counts.ok} ok / ${counts.failed} failed`;
}

/**
 * The first-response line, or `null` when the window measured nothing at all.
 * Same two-part shape as `describeCost`: the caveat qualifies the number so a
 * median over 3 of 40 sessions isn't presented as a claim about all 40.
 */
export function describeFirstResponse(
  fr: FirstResponse | undefined | null,
): { value: string; caveat: string | null } | null {
  if (!fr) return null;
  if (fr.samples === 0 && fr.unmeasured_sessions === 0) return null;
  const unmeasured = fr.unmeasured_sessions;
  const plural = unmeasured === 1 ? '' : 's';
  if (fr.samples === 0 || fr.median_secs === null) {
    return {
      value: 'not measured',
      caveat: `${unmeasured} session${plural} recorded no turn boundary — only tools with an authoritative state source do`,
    };
  }
  const p90 = fr.p90_secs === null ? '' : ` · 90th ${formatDuration(fr.p90_secs)}`;
  return {
    value: `${formatDuration(fr.median_secs)}${p90}`,
    caveat:
      unmeasured > 0
        ? `median of ${fr.samples}; ${unmeasured} session${plural} recorded no turn boundary`
        : `median of ${fr.samples} sessions`,
  };
}
