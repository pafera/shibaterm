import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor, fireEvent } from '@testing-library/react';
import { Project, Session } from '../../types';

/**
 * The session panel's own decisions.
 *
 * It was at 2% line coverage. Everything it composes — the git panel, the
 * timeline, the prompt queue, the stats — has its own suite; what had none was
 * the handful of choices this file makes: when the Fork button may be offered,
 * what an empty rename means, and that the copied resume command comes from the
 * backend rather than being assembled here. The last of those is the reason the
 * button is safe to paste into a terminal at all.
 *
 * The children are stubbed. They are separately tested, they each make their own
 * IPC calls, and rendering them here would make every assertion below depend on
 * five unrelated mocks.
 */

const h = vi.hoisted(() => ({
  invokes: [] as { cmd: string; args: unknown }[],
  canFork: false as boolean | 'throw',
  forkFails: false,
  resumeCommand: 'claude --resume abc123' as string,
  resumeFails: false,
  handoffPack: '# Handoff: demo\n' as string,
  handoffFails: false,
  renameFails: false,
  copied: [] as string[],
  clipboardFails: false,
  errors: [] as { title: string; body: unknown }[],
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string, args: unknown) => {
    h.invokes.push({ cmd, args });
    switch (cmd) {
      case 'can_fork_session':
        if (h.canFork === 'throw') throw new Error('no resume spec');
        return h.canFork;
      case 'fork_session':
        if (h.forkFails) throw new Error('database is locked');
        return { ...baseSession, id: 999, parent_session_id: baseSession.id };
      case 'get_session_resume_command':
        if (h.resumeFails) throw new Error('this tool cannot be resumed');
        return h.resumeCommand;
      case 'session_handoff_pack':
        if (h.handoffFails) throw new Error('no transcript');
        return h.handoffPack;
      case 'rename_session':
        if (h.renameFails) throw new Error('database is locked');
        return undefined;
      default:
        return undefined;
    }
  }),
}));

vi.mock('@tauri-apps/plugin-clipboard-manager', () => ({
  writeText: vi.fn(async (text: string) => {
    if (h.clipboardFails) throw new Error('clipboard unavailable');
    h.copied.push(text);
  }),
}));

vi.mock('../../lib/notifications', () => ({
  notifyError: (title: string, body: unknown) => h.errors.push({ title, body }),
}));

// The composed children, each separately tested.
vi.mock('./SessionGitPanel', () => ({ default: () => null }));
vi.mock('./SessionTools', () => ({ default: () => null }));
vi.mock('./SessionTimeline', () => ({ default: () => null }));
vi.mock('./SessionCostTimeline', () => ({ default: () => null }));
vi.mock('./PromptQueue', () => ({ default: () => null }));
vi.mock('./ForkLineage', () => ({ default: () => null }));
vi.mock('../SessionMetrics', () => ({ SessionStats: () => null }));

import SessionDetail from './SessionDetail';
import { useUiStore } from '../../stores/ui';

const baseSession: Session = {
  id: 42,
  project_id: 1,
  tool: 'claude-code',
  pane_id: null,
  pid: null,
  cwd: '/Users/alice/code/demo',
  bg_color: null,
  started_at: new Date(Date.now() - 60_000).toISOString(),
  ended_at: null,
  status: 'active',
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
  pending_approval: null,
};

const project: Project = {
  id: 1,
  name: 'demo',
  path: '/Users/alice/code/demo',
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

const renderDetail = (session: Partial<Session> = {}, props: Record<string, unknown> = {}) =>
  render(<SessionDetail session={{ ...baseSession, ...session }} project={project} {...props} />);

const calls = (cmd: string) => h.invokes.filter((i) => i.cmd === cmd);

describe('SessionDetail', () => {
  beforeEach(() => {
    h.invokes = [];
    h.canFork = false;
    h.forkFails = false;
    h.resumeCommand = 'claude --resume abc123';
    h.resumeFails = false;
    h.handoffPack = '# Handoff: demo\n';
    h.handoffFails = false;
    h.renameFails = false;
    h.copied = [];
    h.clipboardFails = false;
    h.errors = [];
    act(() => useUiStore.setState({ transcriptViewer: null, fanOutCompare: null }));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('names the tool, the project and the working directory', () => {
    renderDetail();
    expect(screen.getByText('demo')).toBeTruthy();
    expect(screen.getByText('/Users/alice/code/demo')).toBeTruthy();
  });

  it('shows the remote host only for a session that has one', () => {
    const { unmount } = renderDetail();
    expect(screen.queryByText(/⇄/)).toBeNull();
    unmount();

    renderDetail({ remote_host: 'buildbox' });
    expect(screen.getByText(/buildbox/)).toBeTruthy();
  });

  it('opens the transcript viewer for this session', () => {
    renderDetail();
    fireEvent.click(screen.getByLabelText(/View transcript/));
    expect(useUiStore.getState().transcriptViewer).toMatchObject({ sessionId: 42 });
  });

  // ── Fork ────────────────────────────────────────────────────────────────

  /**
   * Which tools can fork is a property of the backend's resume spec. The button
   * is hidden until the answer arrives rather than shown and then withdrawn.
   */
  it('offers the fork button only after the backend says the session can fork', async () => {
    h.canFork = true;
    renderDetail();
    expect(screen.queryByLabelText(/Fork this session/)).toBeNull();
    await waitFor(() => expect(screen.getByLabelText(/Fork this session/)).toBeTruthy());
    expect(calls('can_fork_session')).toEqual([
      { cmd: 'can_fork_session', args: { sessionId: 42 } },
    ]);
  });

  it('never offers it when the backend says no', async () => {
    h.canFork = false;
    renderDetail();
    await waitFor(() => expect(calls('can_fork_session')).toHaveLength(1));
    expect(screen.queryByLabelText(/Fork this session/)).toBeNull();
  });

  /** A failed probe hides the button: an action whose availability is unknown
   *  would end in an error the user cannot act on. */
  it('hides it when the probe itself fails', async () => {
    h.canFork = 'throw';
    renderDetail();
    await waitFor(() => expect(calls('can_fork_session')).toHaveLength(1));
    expect(screen.queryByLabelText(/Fork this session/)).toBeNull();
  });

  it('re-probes when the panel switches to another session', async () => {
    h.canFork = true;
    const { rerender } = renderDetail();
    await waitFor(() => expect(calls('can_fork_session')).toHaveLength(1));

    rerender(<SessionDetail session={{ ...baseSession, id: 43 }} project={project} />);
    await waitFor(() => expect(calls('can_fork_session')).toHaveLength(2));
    expect(calls('can_fork_session')[1].args).toEqual({ sessionId: 43 });
  });

  /**
   * The fork command creates the row and nothing else, exactly as
   * `start_new_session` does — so the caller's follow-up is what spawns it and
   * opens its tab. A fork that never reached that follow-up would be a session
   * row with no window.
   */
  it('hands the forked row to the caller follow-up', async () => {
    h.canFork = true;
    const onForked = vi.fn();
    renderDetail({}, { onForked });
    const button = await screen.findByLabelText(/Fork this session/);

    fireEvent.click(button);

    await waitFor(() => expect(onForked).toHaveBeenCalledTimes(1));
    expect(onForked.mock.calls[0][0]).toMatchObject({ id: 999, parent_session_id: 42 });
  });

  it('reports a failed fork and does not call the follow-up', async () => {
    h.canFork = true;
    h.forkFails = true;
    const onForked = vi.fn();
    renderDetail({}, { onForked });
    fireEvent.click(await screen.findByLabelText(/Fork this session/));

    await waitFor(() => expect(h.errors).toHaveLength(1));
    expect(h.errors[0].title).toBe('Could not fork this session');
    expect(onForked).not.toHaveBeenCalled();
  });

  // ── Resume command ──────────────────────────────────────────────────────

  /**
   * The string is built by the backend from the same `session_resume_command`
   * that the Enter key spawns, so it cannot drift from what actually launches.
   * Assembling it here is the mistake this asserts against.
   */
  it('copies the command the backend builds, verbatim', async () => {
    h.resumeCommand = 'codex resume 7f3a --cd /Users/alice/code/demo';
    renderDetail();
    fireEvent.click(screen.getByLabelText(/Copy the shell command/));

    await waitFor(() =>
      expect(h.copied).toEqual(['codex resume 7f3a --cd /Users/alice/code/demo']),
    );
    expect(calls('get_session_resume_command')).toEqual([
      { cmd: 'get_session_resume_command', args: { sessionId: 42 } },
    ]);
  });

  // ── Handoff pack ────────────────────────────────────────────────────────

  it('copies the handoff pack the backend rendered', async () => {
    h.handoffPack = '# Handoff: demo\n\n- **Tags:** auth\n';
    renderDetail();
    fireEvent.click(screen.getByLabelText(/Copy a handoff pack/));

    await waitFor(() => expect(h.copied).toEqual(['# Handoff: demo\n\n- **Tags:** auth\n']));
    expect(calls('session_handoff_pack')).toEqual([
      { cmd: 'session_handoff_pack', args: { sessionId: 42, lastN: null } },
    ]);
  });

  it('reports a handoff pack that could not be built', async () => {
    h.handoffFails = true;
    renderDetail();
    fireEvent.click(screen.getByLabelText(/Copy a handoff pack/));

    await waitFor(() => expect(h.errors).toHaveLength(1));
    expect(h.errors[0].title).toBe('Could not build a handoff pack for this session');
  });

  it('acknowledges the copy and reverts on its own', async () => {
    vi.useFakeTimers();
    renderDetail();
    fireEvent.click(screen.getByLabelText(/Copy the shell command/));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText('✓ Copied')).toBeTruthy();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(screen.getByText('⧉ Copy resume command')).toBeTruthy();
  });

  it('reports a session that cannot be resumed rather than copying nothing', async () => {
    h.resumeFails = true;
    renderDetail();
    fireEvent.click(screen.getByLabelText(/Copy the shell command/));

    await waitFor(() => expect(h.errors).toHaveLength(1));
    expect(h.copied).toEqual([]);
    expect(screen.queryByText('✓ Copied')).toBeNull();
  });

  // ── Rename ──────────────────────────────────────────────────────────────

  it('renames the session through the backend', async () => {
    renderDetail({ title: 'old name' });
    fireEvent.click(screen.getByLabelText('Rename session: old name'));

    const input = screen.getByLabelText('Session name');
    fireEvent.change(input, { target: { value: 'new name' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() =>
      expect(calls('rename_session')).toEqual([
        { cmd: 'rename_session', args: { sessionId: 42, title: 'new name' } },
      ]),
    );
  });

  /**
   * Clearing the field hands the session back to the title watcher — the
   * backend reads an empty title as "you name it again". Without this there
   * would be no way out of a rename.
   */
  it('an emptied name is sent, so the watcher takes the session back', async () => {
    renderDetail({ title: 'old name' });
    fireEvent.click(screen.getByLabelText('Rename session: old name'));
    const input = screen.getByLabelText('Session name');
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() =>
      expect(calls('rename_session')).toEqual([
        { cmd: 'rename_session', args: { sessionId: 42, title: '' } },
      ]),
    );
  });

  it('an unchanged name asks the backend for nothing', async () => {
    renderDetail({ title: 'same' });
    fireEvent.click(screen.getByLabelText('Rename session: same'));
    const input = screen.getByLabelText('Session name');
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => expect(screen.getByLabelText('Rename session: same')).toBeTruthy());
    expect(calls('rename_session')).toEqual([]);
  });

  it('Escape abandons the edit without writing it', async () => {
    renderDetail({ title: 'keep me' });
    fireEvent.click(screen.getByLabelText('Rename session: keep me'));
    const input = screen.getByLabelText('Session name');
    fireEvent.change(input, { target: { value: 'discarded' } });
    fireEvent.keyDown(input, { key: 'Escape' });

    await waitFor(() => expect(screen.getByLabelText('Rename session: keep me')).toBeTruthy());
    expect(calls('rename_session')).toEqual([]);
  });

  it('reports a rename the backend refused', async () => {
    h.renameFails = true;
    renderDetail({ title: 'old' });
    fireEvent.click(screen.getByLabelText('Rename session: old'));
    const input = screen.getByLabelText('Session name');
    fireEvent.change(input, { target: { value: 'new' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => expect(h.errors).toHaveLength(1));
    expect(h.errors[0].title).toBe('Could not rename this session');
  });

  it('offers a name for a session that has none', () => {
    renderDetail({ title: null });
    expect(screen.getByLabelText('Name this session')).toBeTruthy();
  });

  // ── Fan-out ─────────────────────────────────────────────────────────────

  it('offers the fan-out comparison only for a session that is part of one', () => {
    const { unmount } = renderDetail({ fan_out_group: null });
    expect(screen.queryByText('Compare this fan-out')).toBeNull();
    unmount();

    renderDetail({ fan_out_group: 'grp-1' });
    fireEvent.click(screen.getByText('Compare this fan-out'));
    expect(useUiStore.getState().fanOutCompare).toBe('grp-1');
  });

  it('passes the session directory to the new-session follow-up', () => {
    const onNewSession = vi.fn();
    renderDetail({}, { onNewSession });
    fireEvent.click(screen.getByLabelText(/New session in demo/));
    expect(onNewSession).toHaveBeenCalledWith('/Users/alice/code/demo');
  });
});
