import { describe, it, expect } from 'vitest';
import {
  dataExportFilename,
  digestExportRows,
  escapeCsvCell,
  rowsToCsv,
  rowsToJson,
  trendsExportRows,
} from './dataExport';
import type { ActivityTrends, Digest, DigestProject, ModelSpend } from '../types';

const NO_COST = { usd: 0, unpriced_sessions: 0, unmeasured_sessions: 0, long_context_sessions: 0 };

function model(overrides: Partial<ModelSpend>): ModelSpend {
  return {
    model: 'claude-sonnet',
    sessions: 1,
    usage: { input: 100, output: 50, cached: 10, cache_write: 5 },
    cost: { ...NO_COST, usd: 1.5 },
    cache_hit_rate: null,
    cache_savings_usd: null,
    ...overrides,
  };
}

function project(overrides: Partial<DigestProject>): DigestProject {
  return {
    project_id: 1,
    name: 'alpha',
    path: '/code/alpha',
    sessions: 1,
    ended: 1,
    crashed: 0,
    live: 0,
    total_duration_secs: 60,
    tools: ['claude-code'],
    usage: { input: 200, output: 80, cached: 0, cache_write: 0 },
    cost: { ...NO_COST, usd: 2 },
    by_model: [],
    is_repo: true,
    commits: [],
    commits_truncated: false,
    files: [],
    files_truncated: false,
    ...overrides,
  };
}

describe('escapeCsvCell', () => {
  it('leaves an ordinary cell untouched', () => {
    expect(escapeCsvCell('claude-sonnet')).toBe('claude-sonnet');
    expect(escapeCsvCell(42)).toBe('42');
  });

  it('quotes a cell containing a comma', () => {
    expect(escapeCsvCell('alpha, beta')).toBe('"alpha, beta"');
  });

  it('quotes a cell containing a double quote, doubling the quote', () => {
    expect(escapeCsvCell('say "hi"')).toBe('"say ""hi"""');
  });

  it('quotes a cell containing a newline', () => {
    expect(escapeCsvCell('line1\nline2')).toBe('"line1\nline2"');
  });

  // Formula injection: Excel/Sheets treat a leading =, +, -, or @ as the
  // start of a formula, so a project or model named "=cmd|..." must not
  // execute when the export is opened.
  it.each(['=cmd', '+1+1', '-1+1', '@SUM(A1)'])(
    'guards a cell starting with a formula-triggering character (%s)',
    (raw) => {
      const escaped = escapeCsvCell(raw);
      expect(escaped.replace(/^"/, '')).toMatch(/^'/);
    },
  );

  it('does not guard a cell that merely contains one of those characters mid-string', () => {
    expect(escapeCsvCell('claude-sonnet')).toBe('claude-sonnet');
  });
});

describe('trendsExportRows / digestExportRows', () => {
  it('maps a ModelSpend to a model row with summed tokens', () => {
    const trends = { by_model: [model({})] } as ActivityTrends;
    const [row] = trendsExportRows(trends);
    expect(row).toMatchObject({
      kind: 'model',
      name: 'claude-sonnet',
      sessions: 1,
      input_tokens: 100,
      output_tokens: 50,
      cached_tokens: 10,
      cache_write_tokens: 5,
      total_tokens: 165,
      cost_usd: 1.5,
    });
  });

  it('falls back to a placeholder name for a null model id', () => {
    const trends = { by_model: [model({ model: null })] } as ActivityTrends;
    expect(trendsExportRows(trends)[0].name).toBe('model not reported');
  });

  it('maps a DigestProject to a project row', () => {
    const digest = { projects: [project({})] } as Digest;
    const [row] = digestExportRows(digest);
    expect(row).toMatchObject({
      kind: 'project',
      name: 'alpha',
      sessions: 1,
      total_tokens: 280,
      cost_usd: 2,
    });
  });
});

describe('rowsToCsv', () => {
  it('writes a header, one line per row, and CRLF endings', () => {
    const rows = [...trendsExportRows({ by_model: [model({})] } as ActivityTrends)];
    const csv = rowsToCsv(rows);
    const lines = csv.split('\r\n');
    expect(lines[0]).toBe(
      'kind,name,sessions,input_tokens,output_tokens,cached_tokens,cache_write_tokens,total_tokens,cost_usd',
    );
    expect(lines[1]).toBe('model,claude-sonnet,1,100,50,10,5,165,1.5');
    expect(lines[lines.length - 1]).toBe(''); // trailing CRLF
  });

  it('guards a formula-shaped project/model name in a full row', () => {
    const rows = digestExportRows({ projects: [project({ name: '=HYPERLINK("x")' })] } as Digest);
    const csv = rowsToCsv(rows);
    expect(csv).toContain("'=HYPERLINK");
    expect(csv).not.toMatch(/,=HYPERLINK/);
  });
});

describe('rowsToJson', () => {
  it('serializes rows as a pretty-printed array', () => {
    const rows = digestExportRows({ projects: [project({})] } as Digest);
    const json = rowsToJson(rows);
    expect(JSON.parse(json)).toEqual(rows);
  });
});

describe('dataExportFilename', () => {
  it('names the file after the view, range, and extension', () => {
    expect(
      dataExportFilename('trends', '2026-06-15T00:00:00Z', '2026-06-21T00:00:00Z', 'csv'),
    ).toBe('shibaterm-trends-data-20260615-to-20260621.csv');
    expect(
      dataExportFilename('digest', '2026-06-15T00:00:00Z', '2026-06-21T00:00:00Z', 'json'),
    ).toBe('shibaterm-digest-data-20260615-to-20260621.json');
  });
});
