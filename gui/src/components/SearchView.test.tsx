import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));
vi.mock('@tauri-apps/plugin-clipboard-manager', () => ({
  writeText: vi.fn().mockResolvedValue(undefined),
}));

import SearchView from './SearchView';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import type { ConversationHit, SessionLabel, TranscriptSearchHit } from '../types';

const transcriptHit: TranscriptSearchHit = {
  session_id: 42,
  project_id: 1,
  project_name: 'alpha',
  tool: 'claude-code',
  title: 'the WAL work',
  started_at: '2026-08-01T00:00:00Z',
  match_count: 9,
  snippets: [
    { line: 12, text: 'PRAGMA wal_checkpoint(TRUNCATE);' },
    { line: 40, text: 'wal_checkpoint returned busy' },
  ],
};

const conversationHit: ConversationHit = {
  session_id: 77,
  project_id: 1,
  project_name: 'alpha',
  tool: 'codex',
  title: null,
  started_at: '2026-08-02T00:00:00Z',
  seq: 3,
  role: 'tool',
  tool_name: 'Edit',
  file_path: 'src/db/schema.rs',
  body: 'set wal_checkpoint to TRUNCATE',
};

const answer = (transcripts: TranscriptSearchHit[], conversations: ConversationHit[]) => {
  invokeMock.mockImplementation((cmd: string) => {
    if (cmd === 'search_transcripts') return Promise.resolve(transcripts);
    if (cmd === 'search_conversations')
      return Promise.resolve({ hits: conversations, available: true });
    if (cmd === 'list_failed_sessions') return Promise.resolve([]);
    return Promise.resolve(null);
  });
};

const failedSession: SessionLabel = {
  id: 99,
  project_id: 1,
  project_name: 'alpha',
  tool: 'claude-code',
  title: 'the flaky migration',
  started_at: '2026-08-03T00:00:00Z',
};

beforeEach(() => {
  invokeMock.mockReset();
  answer([], []);
  useDomainStore.setState({ projects: [{ id: 1, name: 'alpha', path: '/work/alpha' } as never] });
  useUiStore.setState({ transcriptViewer: null, selection: { kind: 'none' } });
});

describe('SearchView', () => {
  it('invites a filter on its own before anything is typed', () => {
    render(<SearchView onClose={() => {}} />);
    expect(screen.getByText(/file:pty_manager\.rs/)).toBeTruthy();
  });

  /// What this adds over the palette, which caps at eight sessions and shows
  /// one line each: every snippet, grouped under the session that produced it.
  it('shows every snippet a session matched, grouped under it', async () => {
    answer([transcriptHit], []);
    render(<SearchView onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Search phrase'), {
      target: { value: 'wal_checkpoint' },
    });

    expect(await screen.findByText('the WAL work')).toBeTruthy();
    expect(screen.getByText('12')).toBeTruthy();
    expect(screen.getByText('40')).toBeTruthy();
  });

  /// `match_count` can exceed the snippets shipped — the backend caps per
  /// session, and a truncated answer presented as complete is a wrong one.
  it('says when it is showing part of what matched', async () => {
    answer([transcriptHit], []);
    render(<SearchView onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Search phrase'), { target: { value: 'wal' } });
    expect(await screen.findByText(/2 of 9 matches/)).toBeTruthy();
  });

  it('highlights the phrase without its filter tokens', async () => {
    answer([transcriptHit], []);
    const { container } = render(<SearchView onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Search phrase'), {
      target: { value: 'wal_checkpoint project:alpha' },
    });
    await screen.findByText('the WAL work');
    // `project:alpha` is a scope, not something to highlight.
    const marks = [...container.querySelectorAll('mark')].map((m) => m.textContent);
    expect(marks).toContain('wal_checkpoint');
    expect(marks).not.toContain('project:alpha');
  });

  it('names the file a tool call targeted, which is what file: asked about', async () => {
    answer([], [conversationHit]);
    render(<SearchView onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Search phrase'), {
      target: { value: 'file:schema.rs' },
    });
    expect(await screen.findByText('src/db/schema.rs')).toBeTruthy();
  });

  it('opens the transcript at the phrase that matched', async () => {
    answer([transcriptHit], []);
    const onClose = vi.fn();
    render(<SearchView onClose={onClose} />);
    fireEvent.change(screen.getByLabelText('Search phrase'), { target: { value: 'wal' } });
    fireEvent.click(await screen.findByText('the WAL work'));

    expect(useUiStore.getState().transcriptViewer).toEqual({
      sessionId: 42,
      query: 'wal',
      line: null,
    });
    expect(useUiStore.getState().selection).toEqual({ kind: 'session', id: 42 });
    expect(onClose).toHaveBeenCalled();
  });

  /// The request builders return nothing for an unresolvable filter — correct,
  /// because searching anyway would return results from outside the asked-for
  /// scope — but that was indistinguishable from "no matches".
  it('explains a malformed filter instead of showing an empty result set', async () => {
    render(<SearchView onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Search phrase'), {
      target: { value: 'anything since:lastweek' },
    });
    expect(await screen.findByText(/is not a date/)).toBeTruthy();
    expect(screen.queryByText('Nothing matched.')).toBeNull();
  });

  /// "Nothing matched" and "nothing can be searched" lead to different next
  /// steps, so the missing index is a statement rather than an empty list.
  it('says when the conversation index could not be opened', async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === 'search_transcripts') return Promise.resolve([transcriptHit]);
      return Promise.resolve({ hits: [], available: false });
    });
    render(<SearchView onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Search phrase'), { target: { value: 'wal' } });
    expect(await screen.findByText(/conversation index is not available/)).toBeTruthy();
  });

  it('says nothing matched when nothing did', async () => {
    render(<SearchView onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Search phrase'), { target: { value: 'zzzznope' } });
    await waitFor(() => expect(screen.getByText('Nothing matched.')).toBeTruthy());
  });

  it('lists sessions that failed this week when the chip is clicked', async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === 'list_failed_sessions') return Promise.resolve([failedSession]);
      if (cmd === 'search_transcripts') return Promise.resolve([]);
      return Promise.resolve({ hits: [], available: true });
    });
    render(<SearchView onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Failed this week' }));

    expect(await screen.findByText('the flaky migration')).toBeTruthy();
    expect(invokeMock).toHaveBeenCalledWith(
      'list_failed_sessions',
      expect.objectContaining({ since: expect.any(String) }),
    );
  });

  it('opens with the failed filter engaged when seeded, e.g. from the palette', async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === 'list_failed_sessions') return Promise.resolve([failedSession]);
      if (cmd === 'search_transcripts') return Promise.resolve([]);
      return Promise.resolve({ hits: [], available: true });
    });
    render(<SearchView onClose={() => {}} initialQuery="failed:on" />);
    expect(await screen.findByText('the flaky migration')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Failed this week' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  // The stored transcript has no per-message id, so the matching line's
  // ordinal IS the identity a jump is pointed at.
  it('opens the transcript at the exact line a snippet matched, not the first', async () => {
    answer([transcriptHit], []);
    render(<SearchView onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Search phrase'), { target: { value: 'wal' } });

    fireEvent.click(await screen.findByLabelText('Resume at this message — open line 40'));

    expect(useUiStore.getState().transcriptViewer).toEqual({
      sessionId: 42,
      query: 'wal',
      line: 40,
    });
  });

  // Not spawned, since the session may already be live.
  it('copies the resume command for the session behind a hit', async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === 'search_transcripts') return Promise.resolve([transcriptHit]);
      if (cmd === 'get_session_resume_command') return Promise.resolve('claude --resume abc123');
      return Promise.resolve({ hits: [], available: true });
    });
    render(<SearchView onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Search phrase'), { target: { value: 'wal' } });

    fireEvent.click(await screen.findByLabelText('Copy the command that resumes this session'));

    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('get_session_resume_command', { sessionId: 42 }),
    );
  });
});
