import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));

import BroadcastPromptModal from './BroadcastPromptModal';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import type { Session, ToolCapabilities } from '../types';

const CAPS: ToolCapabilities[] = [
  { id: 'claude-code', display_name: 'Claude Code', authoritative_state: true } as ToolCapabilities,
  { id: 'shell', display_name: 'Shell', authoritative_state: true } as ToolCapabilities,
];

const session = (over: Partial<Session>): Session =>
  ({
    id: 1,
    project_id: 1,
    tool: 'claude-code',
    pane_id: null,
    pid: null,
    cwd: '/x',
    bg_color: null,
    started_at: '2026-01-01T00:00:00Z',
    ended_at: null,
    status: 'waiting',
    external_id: null,
    title: null,
    exit_code: null,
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
    ...over,
  }) as Session;

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockResolvedValue(CAPS);
  useUiStore.setState({ promptQueues: {} });
  useDomainStore.setState({
    sessions: [
      session({ id: 1, status: 'waiting', tool: 'claude-code', title: 'fix bug' }),
      session({ id: 2, status: 'active', tool: 'claude-code', title: 'not waiting' }),
      session({ id: 3, status: 'waiting', tool: 'shell', title: 'a shell' }),
    ],
  });
});

describe('BroadcastPromptModal', () => {
  it('lists only sessions actually waiting on a tool that reports its status', async () => {
    render(<BroadcastPromptModal onClose={vi.fn()} />);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('list_tool_capabilities'));

    expect(screen.getByLabelText(/Include session: Claude Code — fix bug/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/not waiting/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/a shell/)).not.toBeInTheDocument();
  });

  it('pre-checks the initial selection, filtered to eligible sessions', async () => {
    render(<BroadcastPromptModal onClose={vi.fn()} initialSelection={[1, 3]} />);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('list_tool_capabilities'));

    expect(screen.getByText(/1\/1 selected/)).toBeInTheDocument();
  });

  it('queues the typed prompt into every checked session and closes on success', async () => {
    const onClose = vi.fn();
    render(<BroadcastPromptModal onClose={onClose} initialSelection={[1]} />);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('list_tool_capabilities'));

    fireEvent.change(screen.getByLabelText('Broadcast prompt text'), {
      target: { value: 'run the tests' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Queue into 1 session/ }));

    expect(useUiStore.getState().promptQueues[1]).toEqual(['run the tests']);
    expect(onClose).toHaveBeenCalled();
  });

  it('delivers immediately to a waiting session when Send now is ticked', async () => {
    const onClose = vi.fn();
    render(<BroadcastPromptModal onClose={onClose} initialSelection={[1]} />);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('list_tool_capabilities'));

    fireEvent.change(screen.getByLabelText('Broadcast prompt text'), {
      target: { value: 'run the tests' },
    });
    fireEvent.click(screen.getByLabelText('Send now'));
    fireEvent.click(screen.getByRole('button', { name: /Send now to 1 session/ }));

    // Straight out over the PTY, not parked in the queue behind a turn that
    // may never end for a session that is already waiting.
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('write_pty', expect.anything(), expect.anything()),
    );
    expect(useUiStore.getState().promptQueues[1]).toBeUndefined();
    expect(onClose).toHaveBeenCalled();
  });

  it('refuses to send with nothing selected', async () => {
    render(<BroadcastPromptModal onClose={vi.fn()} />);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('list_tool_capabilities'));

    fireEvent.change(screen.getByLabelText('Broadcast prompt text'), {
      target: { value: 'go' },
    });
    expect(screen.getByRole('button', { name: /Queue into/ })).toBeDisabled();
  });
});
