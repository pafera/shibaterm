import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));

import PtyDiagnostics from './PtyDiagnostics';

const diag = {
  session_id: -7,
  bytes_read: 3_000_000,
  bytes_emitted: 1_000_000,
  bytes_dropped: 2_000_000,
  drops: 1,
  resyncs: 0,
  outstanding_credit: 8_000_000,
  credit_limit: 8_388_608,
  held_bytes: 0,
  held_limit: 4_194_304,
  resync_pending: true,
};

function open(container: HTMLElement) {
  const details = container.querySelector('details')!;
  details.open = true;
  fireEvent(details, new Event('toggle'));
}

describe('PtyDiagnostics', () => {
  beforeEach(() => invokeMock.mockReset());

  /** Both commands answer on the same tick; each gets its own shape. */
  function answerWith(pty: unknown, stateSource: string | null) {
    invokeMock.mockImplementation((cmd: string) =>
      Promise.resolve(cmd === 'get_pty_diagnostics' ? pty : stateSource),
    );
  }

  // Collapsed by default so a detail panel left open costs no IPC.
  it('does not poll until opened', () => {
    render(<PtyDiagnostics sessionId={-7} />);
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('shows the counters once opened', async () => {
    answerWith(diag, null);
    const { container } = render(<PtyDiagnostics sessionId={-7} />);
    open(container);
    expect(await screen.findByText('1 (2 MB)')).toBeInTheDocument();
    expect(screen.getByText('0, one owed')).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith('get_pty_diagnostics', { sessionId: -7 });
  });

  it('says so when there is no live PTY', async () => {
    answerWith(null, null);
    const { container } = render(<PtyDiagnostics sessionId={3} />);
    open(container);
    await waitFor(() => expect(invokeMock).toHaveBeenCalled());
    expect(screen.getByText('No live terminal')).toBeInTheDocument();
  });

  // MON-FEAT-3: a tab the monitor is not following shows why, and does so
  // even when there is no live terminal to report on.
  it('names why the state source is not tracking the session', async () => {
    answerWith(null, 'cwd probe paused: another live session shares this directory');
    const { container } = render(<PtyDiagnostics sessionId={3} />);
    open(container);
    expect(
      await screen.findByText('cwd probe paused: another live session shares this directory'),
    ).toBeInTheDocument();
    expect(screen.getByText('State source')).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith('get_state_source_diagnosis', { sessionId: 3 });
  });

  // A shell tab keys on `-terminal_id` and has no watcher at all.
  it('does not ask for a diagnosis for a shell tab', async () => {
    answerWith(diag, null);
    const { container } = render(<PtyDiagnostics sessionId={-7} />);
    open(container);
    await waitFor(() => expect(invokeMock).toHaveBeenCalled());
    expect(invokeMock).not.toHaveBeenCalledWith('get_state_source_diagnosis', expect.anything());
  });
});
