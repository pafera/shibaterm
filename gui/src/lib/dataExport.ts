import type { ActivityTrends, Digest, DigestProject, ModelSpend, TokenTotals } from '../types';

/**
 * CSV/JSON export of the per-model and per-project tokens/cost tables Trends and Digest
 * already render — the numbers behind an expense report, not a new query. Serialized here
 * (frontend) from data the view already holds; the write itself goes through
 * `write_data_export_to_path`, which is `write_export_to_path`'s validation/write plumbing
 * under a `UserFileKind` that allows `.csv`/`.json`.
 */

/** One row of the export: a model or a project, with its tokens and cost. */
export interface DataExportRow {
  kind: 'model' | 'project';
  name: string;
  sessions: number;
  input_tokens: number;
  output_tokens: number;
  cached_tokens: number;
  cache_write_tokens: number;
  total_tokens: number;
  cost_usd: number;
}

const CSV_HEADER = [
  'kind',
  'name',
  'sessions',
  'input_tokens',
  'output_tokens',
  'cached_tokens',
  'cache_write_tokens',
  'total_tokens',
  'cost_usd',
] as const;

function totalOf(usage: TokenTotals): number {
  return usage.input + usage.output + usage.cached + usage.cache_write;
}

function modelRow(model: ModelSpend): DataExportRow {
  return {
    kind: 'model',
    name: model.model ?? 'model not reported',
    sessions: model.sessions,
    input_tokens: model.usage.input,
    output_tokens: model.usage.output,
    cached_tokens: model.usage.cached,
    cache_write_tokens: model.usage.cache_write,
    total_tokens: totalOf(model.usage),
    cost_usd: model.cost.usd,
  };
}

function projectRow(project: DigestProject): DataExportRow {
  return {
    kind: 'project',
    name: project.name,
    sessions: project.sessions,
    input_tokens: project.usage.input,
    output_tokens: project.usage.output,
    cached_tokens: project.usage.cached,
    cache_write_tokens: project.usage.cache_write,
    total_tokens: totalOf(project.usage),
    cost_usd: project.cost.usd,
  };
}

/** Per-model rows (most tokens first, as `ActivityTrends.by_model` already sorts). */
export function trendsExportRows(trends: ActivityTrends): DataExportRow[] {
  return trends.by_model.map(modelRow);
}

/** Per-project rows, in the order `Digest.projects` already lists them. */
export function digestExportRows(digest: Digest): DataExportRow[] {
  return digest.projects.map(projectRow);
}

/**
 * Guard against formula injection: a cell whose text a spreadsheet would
 * read as a formula (leading `=`, `+`, `-`, or `@`) gets a leading `'` so it
 * opens as text. Applied before quoting, so a quoted field still carries it.
 */
function guardFormula(cell: string): string {
  return /^[=+\-@]/.test(cell) ? `'${cell}` : cell;
}

/** One CSV field: formula-guarded, then quoted if it holds a comma, quote, or newline. */
export function escapeCsvCell(value: string | number): string {
  const guarded = guardFormula(String(value));
  return /[",\r\n]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded;
}

function rowToCsvLine(row: DataExportRow): string {
  return CSV_HEADER.map((key) => escapeCsvCell(row[key])).join(',');
}

/** `\r\n` line endings, per RFC 4180 — Excel and Numbers both expect it. */
export function rowsToCsv(rows: DataExportRow[]): string {
  return [CSV_HEADER.join(','), ...rows.map(rowToCsvLine)].join('\r\n') + '\r\n';
}

export function rowsToJson(rows: DataExportRow[]): string {
  return JSON.stringify(rows, null, 2);
}

/** `2026-07-27T00:00:00Z` → `20260727`, matching the Markdown export filenames. */
function compactDate(iso: string): string {
  return iso.slice(0, 10).replace(/-/g, '');
}

export function dataExportFilename(
  view: 'trends' | 'digest',
  since: string,
  until: string,
  ext: 'csv' | 'json',
): string {
  return `shibaterm-${view}-data-${compactDate(since)}-to-${compactDate(until)}.${ext}`;
}
