import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));

const saveMock = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/plugin-dialog', () => ({ save: (...args: unknown[]) => saveMock(...args) }));

import StorageSettings from './StorageSettings';
import { useDomainStore } from '../../stores/domain';
import { DEFAULT_TRANSCRIPTS, type PurgeSummary, type StorageStats } from '../../types';

const STATS: StorageStats = {
  database_bytes: 11_000_000,
  transcript_bytes: 4_200_000,
  transcript_count: 87,
  log_bytes: 3_100_000,
  log_count: 18,
  session_count: 2460,
  project_count: 70,
  sample_count: 5120,
  oldest_session_at: '2025-07-27T12:00:00Z',
  session_history_limit: 1000,
  response_usage_count: 68_412,
};

const PREVIEW: PurgeSummary = {
  sessions: 412,
  transcripts: 87,
  transcript_bytes: 4_200_000,
  response_usage: 61_004,
};

/**
 * Route each command to a canned answer. Defaults cover the happy path; a test
 * overrides only the call it is about.
 */
function mockBackend(overrides: Record<string, unknown> = {}) {
  const answers: Record<string, unknown> = {
    get_storage_stats: STATS,
    preview_session_purge: PREVIEW,
    purge_sessions_older_than: PREVIEW,
    ...overrides,
  };
  invokeMock.mockImplementation((cmd: string) => {
    const answer = answers[cmd];
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  });
}

const purgeCalls = () =>
  invokeMock.mock.calls.filter(([cmd]) => cmd === 'purge_sessions_older_than');

describe('StorageSettings', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    saveMock.mockReset();
    mockBackend();
  });

  it('shows what is on disk once the stats arrive', async () => {
    render(<StorageSettings />);
    expect(await screen.findByText('11 MB')).toBeInTheDocument();
    expect(screen.getByText('87 · 4.2 MB')).toBeInTheDocument();
    expect(screen.getByText('2460')).toBeInTheDocument();
  });

  // The cap is otherwise invisible: a project past it just stops showing older
  // sessions, which looks identical to not having any.
  it('states the per-project history cap', async () => {
    render(<StorageSettings />);
    expect(await screen.findByText(/1,000 most recent sessions/)).toBeInTheDocument();
  });

  // This panel is where the "using a lot of disk" notice sends the user, so it
  // has to answer the question that brought them: is anything trimming these?
  it('says transcripts are kept forever when no retention is configured', async () => {
    useDomainStore.setState({ transcripts: { ...DEFAULT_TRANSCRIPTS, retain_days: null } });
    render(<StorageSettings />);
    expect(await screen.findByText(/kept indefinitely/)).toBeInTheDocument();
    expect(screen.getByText(/retain_days/)).toBeInTheDocument();
  });

  it('names the configured retention window when there is one', async () => {
    useDomainStore.setState({ transcripts: { ...DEFAULT_TRANSCRIPTS, retain_days: 90 } });
    render(<StorageSettings />);
    expect(
      await screen.findByText(/untouched for 90 days are swept at launch/),
    ).toBeInTheDocument();
  });

  it('reports the error rather than an empty panel when stats fail', async () => {
    mockBackend({ get_storage_stats: new Error('disk unreadable') });
    render(<StorageSettings />);
    expect(await screen.findByText(/disk unreadable/)).toBeInTheDocument();
  });

  // The whole safety model: nothing is deletable until the numbers it would
  // act on are on screen.
  it('does not offer Delete until a preview has been taken', async () => {
    render(<StorageSettings />);
    await screen.findByText('11 MB');
    expect(screen.getByRole('button', { name: 'Delete…' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(await screen.findByText(/412 sessions and 87 transcripts/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete…' })).toBeEnabled();
  });

  it('keeps Delete disabled when the preview matched nothing', async () => {
    mockBackend({
      preview_session_purge: {
        sessions: 0,
        transcripts: 0,
        transcript_bytes: 0,
        response_usage: 0,
      },
    });
    render(<StorageSettings />);
    await screen.findByText('11 MB');
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));

    expect(await screen.findByText(/Nothing is older than that/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete…' })).toBeDisabled();
  });

  it('requires a confirmation, and deletes nothing if it is cancelled', async () => {
    render(<StorageSettings />);
    await screen.findByText('11 MB');
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete…' }));

    expect(await screen.findByText(/This cannot be undone/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(purgeCalls()).toHaveLength(0);
  });

  it('purges with the confirmed window and re-reads the stats afterwards', async () => {
    render(<StorageSettings />);
    await screen.findByText('11 MB');
    fireEvent.click(screen.getByRole('button', { name: '30d' }));
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(purgeCalls()).toHaveLength(1));
    expect(purgeCalls()[0][1]).toEqual({ olderThanDays: 30 });
    expect(await screen.findByText(/Deleted 412 sessions/)).toBeInTheDocument();
    // Twice: once on mount, once after the purge changed the numbers.
    expect(invokeMock.mock.calls.filter(([cmd]) => cmd === 'get_storage_stats')).toHaveLength(2);
  });

  // A 365-day preview left on screen while "30d" is selected would put the
  // wrong number in front of the confirmation.
  it('drops the preview when the retention window changes', async () => {
    render(<StorageSettings />);
    await screen.findByText('11 MB');
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    await screen.findByText(/412 sessions and 87 transcripts/);

    fireEvent.click(screen.getByRole('button', { name: '365d' }));
    expect(screen.queryByText(/412 sessions and 87 transcripts/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete…' })).toBeDisabled();
  });

  // Compaction shares the purge window: it acts on the age the user has
  // selected, and reports how many rows it folded.
  it('compacts with the selected window and re-reads the stats', async () => {
    mockBackend({
      compact_usage_samples: { samples_before: 5120, samples_after: 400, removed: 4720 },
    });
    render(<StorageSettings />);
    await screen.findByText('11 MB');
    fireEvent.click(screen.getByRole('button', { name: '30d' }));
    fireEvent.click(screen.getByRole('button', { name: /Compact samples older than 30 days/ }));

    await waitFor(() =>
      expect(invokeMock.mock.calls.filter(([cmd]) => cmd === 'compact_usage_samples')).toHaveLength(
        1,
      ),
    );
    const call = invokeMock.mock.calls.find(([cmd]) => cmd === 'compact_usage_samples')!;
    expect(call[1]).toEqual({ olderThanDays: 30 });
    expect(await screen.findByText(/Folded 4,720 sample rows/)).toBeInTheDocument();
  });

  // ── Ledger export ───────────────────────────────────────────────────────

  // The ledger's honest report: what each session's responses cost, priced.
  // It cannot name the prompt behind a response — nothing persisted links the
  // two — so this is a per-session cost table, not a per-prompt one.
  it('exports the per-session response ledger to the chosen path', async () => {
    saveMock.mockResolvedValue('/Users/alice/Downloads/ledger.csv');
    mockBackend({ export_prompt_stats_csv: '/Users/alice/Downloads/ledger.csv' });
    render(<StorageSettings />);
    await screen.findByText('11 MB');

    fireEvent.click(screen.getByRole('button', { name: 'Export CSV…' }));

    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('export_prompt_stats_csv', {
        path: '/Users/alice/Downloads/ledger.csv',
      }),
    );
  });

  // A cancelled save dialog is not an error and writes nothing.
  it('writes nothing when the ledger save dialog is cancelled', async () => {
    saveMock.mockResolvedValue(null);
    render(<StorageSettings />);
    await screen.findByText('11 MB');

    fireEvent.click(screen.getByRole('button', { name: 'Export CSV…' }));

    await waitFor(() => expect(saveMock).toHaveBeenCalled());
    expect(invokeMock.mock.calls.some(([cmd]) => cmd === 'export_prompt_stats_csv')).toBe(false);
  });
});
