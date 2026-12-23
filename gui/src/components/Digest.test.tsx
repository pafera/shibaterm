import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));
const saveDialogMock = vi.fn();
vi.mock('@tauri-apps/plugin-dialog', () => ({
  save: (...args: unknown[]) => saveDialogMock(...args),
}));

import Digest from './Digest';
import { useUiStore } from '../stores/ui';
import type { ActivityTrends, Digest as DigestData } from '../types';

const NO_TOKENS = { input: 0, output: 0, cached: 0, cache_write: 0 };
const NO_COST = { usd: 0, unpriced_sessions: 0, unmeasured_sessions: 0, long_context_sessions: 0 };

const digest: DigestData = {
  since: '2026-06-15T00:00:00Z',
  until: '2026-06-21T00:00:00Z',
  sessions: 2,
  crashed: 0,
  total_duration_secs: 3600,
  usage: NO_TOKENS,
  cost: NO_COST,
  billing_mode: 'api',
  projects: [
    {
      project_id: 1,
      name: 'alpha',
      path: '/code/alpha',
      sessions: 2,
      ended: 2,
      crashed: 0,
      live: 0,
      total_duration_secs: 3600,
      tools: ['claude-code'],
      usage: NO_TOKENS,
      cost: NO_COST,
      by_model: [{ model: 'claude-opus-4-6', sessions: 2, usage: NO_TOKENS }],
      is_repo: false,
      commits: [],
      commits_truncated: false,
      files: [],
      files_truncated: false,
    },
  ],
};

const trends: ActivityTrends = {
  since: digest.since,
  until: digest.until,
  by_day: [
    {
      day: '2026-06-15',
      sessions: 2,
      usage: NO_TOKENS,
      crashed: 0,
      cache_hit_rate: null,
      cache_savings_usd: null,
    },
  ],
  by_project_week: [],
  by_model: [],
  by_branch: [],
  by_project_outcome: [],
  first_response: { samples: 0, median_secs: null, p90_secs: null, unmeasured_sessions: 0 },
  by_state: [],
  by_agent_tool: [],
  failures: {
    overall: { ok: 0, failed: 0, unmeasured: 0 },
    auto_accept: { ok: 0, failed: 0, unmeasured: 0 },
  },
  sessions: 2,
  usage: NO_TOKENS,
  cost: NO_COST,
};

beforeEach(() => {
  // The chosen view lives in the UI store now (the Trends chord opens the
  // charts directly), and the store outlives a single test.
  useUiStore.getState().setDigestView('summary');
  invokeMock.mockReset();
  saveDialogMock.mockReset();
  saveDialogMock.mockResolvedValue('/Users/test/Downloads/export.csv');
  invokeMock.mockImplementation((cmd: string) => {
    if (cmd === 'get_session_digest') return Promise.resolve(digest);
    if (cmd === 'get_activity_trends') return Promise.resolve(trends);
    return Promise.resolve(null);
  });
});

describe('Digest', () => {
  it('opens on the summary and does not pay for the trends query', async () => {
    // The trends read is four grouped scans plus one over `session_events`;
    // running it on every digest open would slow the view most people never
    // leave.
    render(<Digest />);
    await screen.findByText('alpha');
    // `get_budget_status` rides along — one grouped scan, and the meters sit
    // beside the spend they bound. Trends is the expensive one, and it is what
    // must not run until asked for.
    expect(invokeMock.mock.calls.map((c) => c[0])).not.toContain('get_activity_trends');
    expect(invokeMock.mock.calls.map((c) => c[0])).toContain('get_session_digest');
  });

  it('fetches and renders the charts when the trends view is chosen', async () => {
    render(<Digest />);
    await screen.findByText('alpha');
    fireEvent.click(screen.getByRole('radio', { name: 'Trends' }));
    await waitFor(() => expect(screen.getByLabelText('Sessions per day')).toBeTruthy());
    expect(invokeMock.mock.calls.some((c) => c[0] === 'get_activity_trends')).toBe(true);
  });

  it('asks both views about the same window, down to the millisecond', async () => {
    // Two `new Date()` calls in two effects would put the summary and the
    // charts a few hundred milliseconds — and, across midnight, a day — apart.
    render(<Digest />);
    await screen.findByText('alpha');
    fireEvent.click(screen.getByRole('radio', { name: 'Trends' }));
    await waitFor(() =>
      expect(invokeMock.mock.calls.some((c) => c[0] === 'get_activity_trends')).toBe(true),
    );
    const summaryArgs = invokeMock.mock.calls.find((c) => c[0] === 'get_session_digest')?.[1] as {
      since: string;
      until: string;
    };
    const trendsArgs = invokeMock.mock.calls.find((c) => c[0] === 'get_activity_trends')?.[1] as {
      since: string;
      until: string;
    };
    expect(trendsArgs.since).toBe(summaryArgs.since);
    expect(trendsArgs.until).toBe(summaryArgs.until);
  });

  it('refetches the charts when the range changes underneath them', async () => {
    render(<Digest />);
    await screen.findByText('alpha');
    fireEvent.click(screen.getByRole('radio', { name: 'Trends' }));
    await waitFor(() =>
      expect(invokeMock.mock.calls.filter((c) => c[0] === 'get_activity_trends')).toHaveLength(1),
    );
    fireEvent.click(screen.getByRole('radio', { name: '30 days' }));
    await waitFor(() =>
      expect(invokeMock.mock.calls.filter((c) => c[0] === 'get_activity_trends')).toHaveLength(2),
    );
  });

  it('shows a failed trends fetch in place rather than behind the overlay', async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === 'get_session_digest') return Promise.resolve(digest);
      return Promise.reject(new Error('no such table'));
    });
    render(<Digest />);
    await screen.findByText('alpha');
    fireEvent.click(screen.getByRole('radio', { name: 'Trends' }));
    expect(await screen.findByText(/no such table/)).toBeTruthy();
  });

  it('says the range was quiet rather than drawing an empty chart', async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === 'get_session_digest') return Promise.resolve(digest);
      return Promise.resolve({ ...trends, sessions: 0, by_day: [] });
    });
    render(<Digest />);
    await screen.findByText('alpha');
    fireEvent.click(screen.getByRole('radio', { name: 'Trends' }));
    expect(await screen.findByText('No sessions ran in this range')).toBeTruthy();
  });

  it('exports CSV data with model rows fetched on demand from the summary view', async () => {
    render(<Digest />);
    await screen.findByText('alpha');
    // Never left the summary view — the by_model breakdown must still be
    // fetched rather than requiring a prior Trends visit.
    fireEvent.click(screen.getByRole('button', { name: 'Export CSV…' }));
    await waitFor(() =>
      expect(invokeMock.mock.calls.some((c) => c[0] === 'write_data_export_to_path')).toBe(true),
    );
    expect(invokeMock.mock.calls.some((c) => c[0] === 'get_activity_trends')).toBe(true);
    const call = invokeMock.mock.calls.find((c) => c[0] === 'write_data_export_to_path');
    const args = call?.[1] as { path: string; contents: string };
    expect(args.path).toBe('/Users/test/Downloads/export.csv');
    expect(args.contents).toContain('project,alpha');
  });

  it('exports JSON data reusing an already-fetched trends result', async () => {
    saveDialogMock.mockResolvedValue('/Users/test/Downloads/export.json');
    render(<Digest />);
    await screen.findByText('alpha');
    fireEvent.click(screen.getByRole('radio', { name: 'Trends' }));
    await waitFor(() =>
      expect(invokeMock.mock.calls.some((c) => c[0] === 'get_activity_trends')).toBe(true),
    );
    invokeMock.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Export JSON…' }));
    await waitFor(() =>
      expect(invokeMock.mock.calls.some((c) => c[0] === 'write_data_export_to_path')).toBe(true),
    );
    // Already have trends for this range; exporting must not re-fetch it.
    expect(invokeMock.mock.calls.some((c) => c[0] === 'get_activity_trends')).toBe(false);
    const call = invokeMock.mock.calls.find((c) => c[0] === 'write_data_export_to_path');
    const args = call?.[1] as { path: string; contents: string };
    expect(JSON.parse(args.contents)).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: 'project', name: 'alpha' })]),
    );
  });

  it('advises a per-project repricing, labelled as the same tokens elsewhere', async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === 'get_session_digest') return Promise.resolve(digest);
      if (cmd === 'list_priced_models') return Promise.resolve(['claude-haiku-4-5']);
      if (cmd === 'reprice_window')
        return Promise.resolve({ current_usd: 4, reprice_usd: 1, delta_usd: -3 });
      return Promise.resolve(null);
    });
    render(<Digest />);
    await screen.findByText('alpha');
    const select = await screen.findByLabelText(/Same tokens on/);
    fireEvent.change(select, { target: { value: 'claude-haiku-4-5' } });
    expect(await screen.findByText(/alpha: on claude-haiku-4-5, these tokens/)).toBeTruthy();
    // The delta is 75% of the current spend, past the nudge threshold.
    expect(screen.getByText(/switching could save about that much/)).toBeTruthy();
    expect(screen.getByText(/not of the same work/)).toBeTruthy();
  });

  it('does not write anything when the export dialog is cancelled', async () => {
    saveDialogMock.mockResolvedValue(null);
    render(<Digest />);
    await screen.findByText('alpha');
    fireEvent.click(screen.getByRole('button', { name: 'Export CSV…' }));
    await waitFor(() => expect(saveDialogMock).toHaveBeenCalled());
    expect(invokeMock.mock.calls.some((c) => c[0] === 'write_data_export_to_path')).toBe(false);
  });
});
