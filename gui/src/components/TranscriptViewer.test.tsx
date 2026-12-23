import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';

// The viewer pulls in the Tauri core module at import time; mock it so the
// module graph loads under jsdom and so each test can script the transcript
// the backend returns.
const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn().mockResolvedValue(() => {}) }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ save: vi.fn() }));

import TranscriptViewer from './TranscriptViewer';
import { save } from '@tauri-apps/plugin-dialog';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import type { Project, Session } from '../types';

const project: Project = {
  id: 1,
  name: 'shibaterm',
  path: '/repos/shibaterm',
  bg_color: null,
  terminal_theme: null,
  discovered: false,
  auto_accept: false,
  transcripts_enabled: null,
  notifications_mode: null,
  created_at: null,
  updated_at: null,
  workspace: null,
  archived: false,
};

const session: Session = {
  id: 7,
  project_id: 1,
  tool: 'claude-code',
  pane_id: null,
  pid: null,
  cwd: '/repos/shibaterm',
  bg_color: null,
  started_at: '2026-07-27T10:00:00Z',
  ended_at: null,
  status: 'ended',
  external_id: null,
  title: 'wal fix',
  exit_code: 0,
  tab_position: null,
  auto_accept: false,
  input_tokens: 0,
  output_tokens: 0,
  cached_tokens: 0,
  cache_write_tokens: 0,
  subagent_tokens: 0,
  model: null,
  git_branch: null,
  git_head_start: null,
  parent_session_id: null,
  remote_host: null,
  fan_out_group: null,
  tags: null,
  transcript_missing: false,
  pending_approval: null,
};

const TRANSCRIPT = ['first line', 'fixed the WAL pragma', 'third line', 'WAL pragma again'].join(
  '\n',
);

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockResolvedValue(TRANSCRIPT);
  vi.mocked(save).mockReset();
  useDomainStore.setState({ sessions: [session], projects: [project] });
  useUiStore.setState({ transcriptViewer: null });
});

describe('TranscriptViewer', () => {
  it('renders nothing until a session is opened', () => {
    const { container } = render(<TranscriptViewer />);
    expect(container).toBeEmptyDOMElement();
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('loads the transcript for the opened session and labels it', async () => {
    useUiStore.getState().openTranscriptViewer(7);
    render(<TranscriptViewer />);

    await waitFor(() => expect(screen.getByText('fixed the WAL pragma')).toBeTruthy());
    expect(invokeMock).toHaveBeenCalledWith('get_session_transcript', { sessionId: 7 });
    expect(screen.getByText('shibaterm — Claude Code')).toBeTruthy();
  });

  it('counts matches for the query it was opened with', async () => {
    // A palette hit opens the viewer already searching for the phrase — landing
    // at line 1 of a megabyte would waste the search that got the user here.
    useUiStore.getState().openTranscriptViewer(7, 'wal pragma');
    render(<TranscriptViewer />);

    await waitFor(() => expect(screen.getByText('1/2')).toBeTruthy());
  });

  it('steps through matches with the next control, wrapping at the end', async () => {
    useUiStore.getState().openTranscriptViewer(7, 'wal pragma');
    render(<TranscriptViewer />);
    await waitFor(() => expect(screen.getByText('1/2')).toBeTruthy());

    fireEvent.click(screen.getByLabelText('Next match'));
    expect(screen.getByText('2/2')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Next match'));
    expect(screen.getByText('1/2')).toBeTruthy();
  });

  it('says so when a query matches nothing', async () => {
    useUiStore.getState().openTranscriptViewer(7);
    render(<TranscriptViewer />);
    await waitFor(() => expect(screen.getByText('first line')).toBeTruthy());

    fireEvent.change(screen.getByLabelText('Find in transcript'), {
      target: { value: 'nowhere' },
    });
    expect(screen.getByText('no matches')).toBeTruthy();
  });

  it('explains an absent transcript instead of showing an empty pane', async () => {
    // Sessions imported by discovery ran in another terminal — we never saw
    // their output, and a blank viewer would read as a bug.
    invokeMock.mockResolvedValue(null);
    useUiStore.getState().openTranscriptViewer(7);
    render(<TranscriptViewer />);

    await waitFor(() => expect(screen.getByText(/No transcript stored/)).toBeTruthy());
  });

  // A rejected read is not "this session has no transcript": saying so sends
  // the user looking for a setting that is not the problem.
  it('reports a load failure as a failure', async () => {
    invokeMock.mockRejectedValueOnce(new Error('permission denied'));
    render(<TranscriptViewer />);
    act(() => useUiStore.getState().openTranscriptViewer(7));

    expect(await screen.findByText(/Couldn't load the transcript: permission denied/)).toBeTruthy();
    expect(screen.queryByText(/No transcript stored/)).toBeNull();
  });

  it('says an empty transcript produced no output', async () => {
    // `''.split('\n')` is `['']`, so the line list can never be empty and the
    // notice has to key off the text itself.
    invokeMock.mockResolvedValueOnce('');
    render(<TranscriptViewer />);
    act(() => useUiStore.getState().openTranscriptViewer(7));

    expect(await screen.findByText('This session produced no output.')).toBeTruthy();
  });

  it('closes on Escape', async () => {
    useUiStore.getState().openTranscriptViewer(7);
    render(<TranscriptViewer />);
    await waitFor(() => expect(screen.getByText('first line')).toBeTruthy());

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(useUiStore.getState().transcriptViewer).toBeNull();
  });

  it('confirms the secret-redaction warning in-app before the save dialog opens', async () => {
    // `window.confirm` never fires under WKWebView — the dialog plugin replaces
    // it with an async function whose Promise is always truthy — so the warning
    // was dead and the export proceeded silently. The in-app confirm restores it.
    useUiStore.getState().openTranscriptViewer(7);
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === 'preview_transcript_redaction')
        return Promise.resolve({ redacted: 1, suspected: 0 });
      if (cmd === 'export_session_transcript') return Promise.resolve('/tmp/out.md');
      return Promise.resolve(TRANSCRIPT);
    });
    vi.mocked(save).mockResolvedValue('/tmp/out.md');

    render(<TranscriptViewer />);
    await waitFor(() => expect(screen.getByText('first line')).toBeTruthy());

    fireEvent.click(screen.getByLabelText('Export transcript to a Markdown file'));

    // The warning is shown and the save dialog is held back until accepted.
    await waitFor(() => expect(screen.getByTestId('export-warning')).toBeTruthy());
    expect(save).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Export anyway' }));

    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(invokeMock).toHaveBeenCalledWith('export_session_transcript', {
      sessionId: 7,
      path: '/tmp/out.md',
    });
  });

  it('lists secret locations by line number — never the value — and purges on request', async () => {
    useUiStore.getState().openTranscriptViewer(7);
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === 'session_secret_report') {
        return Promise.resolve({
          redacted: 1,
          suspected: 1,
          locations: [
            { line: 2, kind: 'redacted' },
            { line: 4, kind: 'suspected' },
          ],
        });
      }
      if (cmd === 'purge_session_transcript') return Promise.resolve(null);
      return Promise.resolve(TRANSCRIPT);
    });

    render(<TranscriptViewer />);
    await waitFor(() => expect(screen.getByText('first line')).toBeTruthy());

    fireEvent.click(screen.getByLabelText('Secrets seen'));
    await waitFor(() => expect(screen.getByTestId('secrets-panel')).toBeTruthy());
    expect(invokeMock).toHaveBeenCalledWith('session_secret_report', { sessionId: 7 });

    // Line numbers only: the panel names where, never what.
    const panel = screen.getByTestId('secrets-panel');
    expect(within(panel).getByText('2')).toBeTruthy();
    expect(within(panel).getByText('4')).toBeTruthy();
    expect(panel.textContent).not.toContain('sk-ant');

    fireEvent.click(within(panel).getByRole('button', { name: 'Purge transcript…' }));
    // Irreversible, so it asks first.
    fireEvent.click(within(panel).getByRole('button', { name: 'Delete permanently' }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('purge_session_transcript', { sessionId: 7 }),
    );
    // The transcript is gone from the viewer once purged.
    await waitFor(() => expect(screen.getByText(/No transcript stored/)).toBeTruthy());
  });

  // A search snippet's "resume at this message" lands on the exact line it
  // matched — the ordinal is the only identity the stored transcript has.
  it('lands on the exact line a search snippet pointed at', async () => {
    useUiStore.getState().openTranscriptViewer(7, '', 3);
    const { container } = render(<TranscriptViewer />);

    await waitFor(() => expect(screen.getByText('third line')).toBeTruthy());
    const current = container.querySelector('[data-current]');
    expect(current?.textContent).toContain('third line');
  });
});
