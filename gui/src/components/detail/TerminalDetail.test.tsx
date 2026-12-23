import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));

import TerminalDetail from './TerminalDetail';
import { useDomainStore } from '../../stores/domain';
import { useUiStore } from '../../stores/ui';
import type { Session, SupportingTerminal } from '../../types';

const terminal: SupportingTerminal = {
  id: 7,
  session_id: 3,
  pty_key: 'pty-7',
  label: 'build',
  created_at: new Date().toISOString(),
};

const session = {
  id: 3,
  project_id: 1,
  tool: 'claude-code',
  cwd: '/work/alpha',
  status: 'active',
  started_at: new Date().toISOString(),
  title: 'the WAL work',
} as Session;

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockResolvedValue(undefined);
  useDomainStore.setState({
    supportingTerminals: [terminal],
    sessions: [session],
    terminalActiveProcesses: {},
    activeTabs: [3, -7],
  });
  useUiStore.setState({ selection: { kind: 'terminal', id: 7 } });
});

describe('TerminalDetail', () => {
  /// The four facts a shell has. Before this panel existed, selecting a shell
  /// row resolved to its parent session, so a shell showed the AI session's
  /// transcript, git panel and prompt queue — none of which describe it.
  it('shows what is running, where, and what it belongs to', () => {
    useDomainStore.setState({ terminalActiveProcesses: { 7: 'npm run dev' } });
    render(<TerminalDetail terminal={terminal} session={session} project={undefined} />);

    expect(screen.getByText('npm run dev')).toBeTruthy();
    expect(screen.getByText('/work/alpha')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'the WAL work' })).toBeTruthy();
  });

  it('says a shell is at its prompt rather than showing a gap', () => {
    render(<TerminalDetail terminal={terminal} session={session} project={undefined} />);
    expect(screen.getByText('At the prompt')).toBeTruthy();
  });

  /// The label is otherwise written only by the OSC-title watcher, so three
  /// plain `bash` shells in one session are told apart by nothing.
  it('renames the terminal and applies it optimistically', async () => {
    render(<TerminalDetail terminal={terminal} session={session} project={undefined} />);
    fireEvent.click(screen.getByRole('button', { name: /Rename terminal/ }));
    const input = screen.getByLabelText('Terminal name');
    fireEvent.change(input, { target: { value: 'watcher' } });
    fireEvent.blur(input);

    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('set_terminal_label', {
        terminalId: 7,
        label: 'watcher',
      }),
    );
    await waitFor(() =>
      expect(useDomainStore.getState().supportingTerminals[0].label).toBe('watcher'),
    );
  });

  it('abandons the edit on Escape', () => {
    render(<TerminalDetail terminal={terminal} session={session} project={undefined} />);
    fireEvent.click(screen.getByRole('button', { name: /Rename terminal/ }));
    const input = screen.getByLabelText('Terminal name');
    fireEvent.change(input, { target: { value: 'nope' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('jumps to the owning session', () => {
    render(<TerminalDetail terminal={terminal} session={session} project={undefined} />);
    fireEvent.click(screen.getByRole('button', { name: 'the WAL work' }));
    expect(useUiStore.getState().selection).toEqual({ kind: 'session', id: 3 });
  });

  it('survives an owner that is no longer listed', () => {
    render(<TerminalDetail terminal={terminal} session={undefined} project={undefined} />);
    expect(screen.getByText(/no longer listed/)).toBeTruthy();
    expect(screen.getByText('Unknown')).toBeTruthy();
  });
});

describe('selection after a terminal closes', () => {
  /// Closing a helper shell is a step inside a session, not a departure from
  /// it — landing on the welcome screen would be.
  it('falls back to the session the terminal belonged to', () => {
    useDomainStore.getState().closeTab(-7);
    expect(useUiStore.getState().selection).toEqual({ kind: 'session', id: 3 });
  });
});
