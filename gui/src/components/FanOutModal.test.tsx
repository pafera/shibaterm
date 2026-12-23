import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';

const invokeMock = vi.fn();
const openMock = vi.fn();
const homeDirMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));
vi.mock('@tauri-apps/api/path', () => ({ homeDir: () => homeDirMock() }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: (...args: unknown[]) => openMock(...args) }));

import FanOutModal from './FanOutModal';
import type { Session, ToolCapabilities } from '../types';

let nextSessionId = 1;
const session = (): Session => ({ id: nextSessionId++, tool: 'claude-code' }) as unknown as Session;

function caps(id: string): ToolCapabilities {
  return {
    id,
    display_name: id,
    available: true,
    builtin: true,
    can_resume: true,
    can_fork: false,
    has_auto_accept: false,
    authoritative_state: true,
    tracks_usage: true,
    auto_titles: true,
    discoverable: true,
  };
}

// `shell` is included on purpose: the modal has to filter it out, and a fixture
// that never offered it could not catch a regression that stopped filtering.
const TOOLS = ['claude-code', 'codex', 'shell'].map(caps);

function mockBackend(overrides: Record<string, unknown> = {}) {
  invokeMock.mockImplementation((cmd: string) => {
    if (cmd in overrides) {
      const answer = overrides[cmd];
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
    }
    if (cmd === 'list_tool_capabilities') return Promise.resolve(TOOLS);
    // Named rather than left to the catch-all: the fallback answers with a
    // session, and a preset list arriving as a session row would both break
    // the picker and consume an id the start-order assertions count on.
    if (cmd === 'list_session_presets') return Promise.resolve([]);
    if (cmd === 'record_session_preset') return Promise.resolve(null);
    if (cmd === 'list_remote_hosts') return Promise.resolve([]);
    if (cmd === 'list_remote_host_profiles') return Promise.resolve([]);
    return Promise.resolve(session());
  });
}

function setup(initialPath = '/repo') {
  const onClose = vi.fn();
  const onStarted = vi.fn().mockResolvedValue(undefined);
  render(<FanOutModal initialPath={initialPath} onClose={onClose} onStarted={onStarted} />);
  return { onClose, onStarted };
}

const worktreeCalls = () =>
  invokeMock.mock.calls.filter(([cmd]) => cmd === 'start_worktree_session');
const plainCalls = () => invokeMock.mock.calls.filter(([cmd]) => cmd === 'start_new_session');
const branch = () => screen.getByRole('textbox', { name: 'Branch name' });
const prompt = () => screen.getByRole('textbox', { name: 'Prompt' });
// `getByLabelText`, not `getByRole('textbox')`: the field carries a `list=`
// of known hosts, which gives the input the `combobox` role instead.
const remote = () => screen.getByLabelText('Remote host');
const start = () => screen.getByRole('button', { name: /^(Start|Retry remaining)/ });

describe('FanOutModal', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    openMock.mockReset();
    homeDirMock.mockReset();
    homeDirMock.mockResolvedValue('/Users/sam');
    nextSessionId = 1;
    mockBackend();
  });

  it('offers the AI tools and never a bare shell', async () => {
    setup();
    expect(await screen.findByRole('button', { name: 'codex' })).toBeInTheDocument();
    // A fan-out is a comparison of agents; a shell has no prompt to receive.
    expect(screen.queryByRole('button', { name: 'shell' })).toBeNull();
  });

  it('starts one worktree session per selected tool', async () => {
    const { onStarted, onClose } = setup();
    fireEvent.click(await screen.findByRole('button', { name: 'codex' }));
    fireEvent.change(branch(), { target: { value: 'attempt' } });

    fireEvent.click(start());

    await waitFor(() => expect(worktreeCalls()).toHaveLength(2));
    // The tool id is folded into each branch, so two agents never share a
    // checkout — the collision that would merge their edits into one diff.
    expect(worktreeCalls().map(([, args]) => args)).toEqual([
      {
        path: '/repo',
        tool: 'claude-code',
        branch: 'attempt-claude-code',
        remoteHost: null,
        fanOutGroup: expect.any(String),
      },
      {
        path: '/repo',
        tool: 'codex',
        branch: 'attempt-codex',
        remoteHost: null,
        fanOutGroup: expect.any(String),
      },
    ]);
    // One group for the whole fan-out, decided before the first session is
    // created — it is the only thing linking the N sessions the comparison
    // view reads.
    const groups = new Set(
      worktreeCalls().map(([, args]) => (args as { fanOutGroup: string }).fanOutGroup),
    );
    expect(groups.size).toBe(1);
    expect(onStarted).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('runs a single tool in place when no branch is given', async () => {
    const { onStarted } = setup();
    fireEvent.change(prompt(), { target: { value: 'do the thing' } });

    fireEvent.click(start());

    await waitFor(() => expect(plainCalls()).toHaveLength(1));
    expect(plainCalls()[0][1]).toEqual({
      path: '/repo',
      tool: 'claude-code',
      remoteHost: null,
      fanOutGroup: expect.any(String),
    });
    expect(worktreeCalls()).toHaveLength(0);
    expect(onStarted).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }), 'do the thing');
  });

  it('threads a typed host into start_worktree_session', async () => {
    setup();
    fireEvent.change(remote(), { target: { value: 'me@build-box' } });
    fireEvent.change(branch(), { target: { value: 'attempt' } });

    fireEvent.click(start());

    await waitFor(() => expect(worktreeCalls()).toHaveLength(1));
    expect(worktreeCalls()[0][1]).toEqual({
      path: '/repo',
      tool: 'claude-code',
      branch: 'attempt',
      remoteHost: 'me@build-box',
      fanOutGroup: expect.any(String),
    });
  });

  it('threads a typed host into start_new_session', async () => {
    setup();
    fireEvent.change(remote(), { target: { value: 'me@build-box' } });

    fireEvent.click(start());

    await waitFor(() => expect(plainCalls()).toHaveLength(1));
    expect(plainCalls()[0][1]).toEqual({
      path: '/repo',
      tool: 'claude-code',
      remoteHost: 'me@build-box',
      fanOutGroup: expect.any(String),
    });
  });

  it('fills the host and directory from a saved profile', async () => {
    mockBackend({
      list_remote_host_profiles: [
        { nickname: 'GPU box', host: 'gpu.example.com', default_cwd: '/data/work' },
      ],
    });
    setup();
    fireEvent.change(await screen.findByLabelText('Saved remote host'), {
      target: { value: 'GPU box' },
    });

    expect(remote()).toHaveValue('gpu.example.com');
    expect(screen.getByRole('textbox', { name: 'Directory' })).toHaveValue('/data/work');
  });

  it('offers no picker when nothing is saved', async () => {
    setup();
    await waitFor(() => expect(remote()).toBeInTheDocument());
    expect(screen.queryByLabelText('Saved remote host')).toBeNull();
  });

  it('refuses several agents in one directory, before reaching the backend', async () => {
    setup();
    fireEvent.click(await screen.findByRole('button', { name: 'codex' }));

    // The preview says so before Start is even pressed, and Start is disabled.
    // Asserted on the status line specifically: the branch field's own caveat
    // also mentions worktrees, and the refusal is the one that must appear.
    expect(screen.getByRole('status')).toHaveTextContent(/own worktree/);
    expect(start()).toBeDisabled();
    expect(worktreeCalls()).toHaveLength(0);
  });

  it('previews the count before anything is created on disk', async () => {
    setup();
    fireEvent.change(branch(), { target: { value: 'attempt' } });
    expect(
      screen.getByText('Start 1 claude-code session on a new worktree, attempt.'),
    ).toBeInTheDocument();

    fireEvent.click(await screen.findByRole('button', { name: 'codex' }));
    expect(
      screen.getByText('Start 2 sessions (claude-code, codex), each on its own new worktree.'),
    ).toBeInTheDocument();
  });

  it('refuses a blank directory', async () => {
    setup('   ');
    fireEvent.click(start());
    expect(await screen.findByText('Please enter a directory path.')).toBeInTheDocument();
    expect(plainCalls()).toHaveLength(0);
  });

  it('keeps what succeeded when a later target fails', async () => {
    // Rolling back would delete a worktree the user can already see.
    let call = 0;
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === 'list_tool_capabilities') return Promise.resolve(TOOLS);
      if (cmd === 'list_session_presets') return Promise.resolve([]);
      if (cmd === 'record_session_preset') return Promise.resolve(null);
      if (cmd === 'list_remote_hosts') return Promise.resolve([]);
      if (cmd === 'list_remote_host_profiles') return Promise.resolve([]);
      call += 1;
      return call === 1
        ? Promise.resolve(session())
        : Promise.reject(new Error('fatal: index.lock exists'));
    });
    const { onStarted, onClose } = setup();
    fireEvent.click(await screen.findByRole('button', { name: 'codex' }));
    fireEvent.change(branch(), { target: { value: 'attempt' } });

    fireEvent.click(start());

    expect(await screen.findByText(/index.lock exists/)).toBeInTheDocument();
    expect(onStarted).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('says how many targets started and offers to retry only the rest', async () => {
    let call = 0;
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === 'list_tool_capabilities') return Promise.resolve(TOOLS);
      if (cmd === 'list_session_presets') return Promise.resolve([]);
      if (cmd === 'record_session_preset') return Promise.resolve(null);
      if (cmd === 'list_remote_hosts') return Promise.resolve([]);
      if (cmd === 'list_remote_host_profiles') return Promise.resolve([]);
      call += 1;
      return call === 2
        ? Promise.reject(new Error('fatal: index.lock exists'))
        : Promise.resolve(session());
    });
    const { onClose } = setup();
    fireEvent.click(await screen.findByRole('button', { name: 'codex' }));
    fireEvent.change(branch(), { target: { value: 'attempt' } });

    fireEvent.click(start());

    expect(await screen.findByText(/index.lock exists/)).toBeInTheDocument();
    // The one that got through is still open; the modal now says how far it
    // got and offers to finish the job rather than a bare error beside "Start".
    expect(screen.getByRole('status')).toHaveTextContent(
      'Started 1 of 2. Retry to start the rest.',
    );
    expect(screen.getByRole('button', { name: 'Retry remaining (1)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('resumes from the failed target instead of re-creating the sessions already started', async () => {
    let call = 0;
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === 'list_tool_capabilities') return Promise.resolve(TOOLS);
      if (cmd === 'list_session_presets') return Promise.resolve([]);
      if (cmd === 'record_session_preset') return Promise.resolve(null);
      if (cmd === 'list_remote_hosts') return Promise.resolve([]);
      if (cmd === 'list_remote_host_profiles') return Promise.resolve([]);
      call += 1;
      // The second worktree of the first attempt fails; the retry succeeds.
      return call === 2
        ? Promise.reject(new Error('fatal: index.lock exists'))
        : Promise.resolve(session());
    });
    const { onStarted, onClose } = setup();
    fireEvent.click(await screen.findByRole('button', { name: 'codex' }));
    fireEvent.change(branch(), { target: { value: 'attempt' } });

    fireEvent.click(start());
    expect(await screen.findByText(/index.lock exists/)).toBeInTheDocument();
    expect(worktreeCalls()).toHaveLength(2);
    expect(onStarted).toHaveBeenCalledTimes(1);

    fireEvent.click(start());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    // The first target is not created a second time: three calls, not four.
    expect(worktreeCalls()).toHaveLength(3);
    expect(onStarted).toHaveBeenCalledTimes(2);
    // And every session stays in the one group the comparison view reads.
    const groups = new Set(
      worktreeCalls().map(([, args]) => (args as { fanOutGroup: string }).fanOutGroup),
    );
    expect(groups.size).toBe(1);
  });

  it('takes a directory from the folder picker', async () => {
    openMock.mockResolvedValue('/picked/repo');
    setup();

    fireEvent.click(screen.getByRole('button', { name: 'Browse…' }));

    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Directory' })).toHaveValue('/picked/repo'),
    );
  });

  it('leaves the tool selection alone when the capability probe fails', async () => {
    mockBackend({ list_tool_capabilities: new Error('backend down') });
    setup();
    fireEvent.change(prompt(), { target: { value: 'go' } });

    fireEvent.click(start());

    // The default selection still works: failing to describe the tools is not
    // a reason to stop the user starting one.
    await waitFor(() => expect(plainCalls()).toHaveLength(1));
  });

  it('closes on Cancel', async () => {
    const { onClose } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalled();
  });

  describe('remembered configurations', () => {
    const preset = (over: Record<string, unknown> = {}) => ({
      id: 1,
      scope: 'fanout',
      path: '/code/atlas',
      tools: 'claude-code,codex',
      branch: 'attempt',
      remote_host: null,
      prompt: 'refactor the auth middleware',
      used_at: '2026-08-31T00:00:00Z',
      ...over,
    });

    it('fills every field from the preset that was picked', async () => {
      mockBackend({ list_session_presets: [preset()] });
      setup('/repo');
      fireEvent.click(await screen.findByRole('button', { name: /^Use configuration:/ }));

      expect(screen.getByRole('textbox', { name: 'Directory' })).toHaveValue('/code/atlas');
      expect(branch()).toHaveValue('attempt');
      expect(prompt()).toHaveValue('refactor the auth middleware');
      expect(screen.getByRole('button', { name: 'codex' })).toHaveAttribute('aria-pressed', 'true');
    });

    it('restores a remembered host into the Remote field', async () => {
      mockBackend({ list_session_presets: [preset({ remote_host: 'me@build-box' })] });
      setup('/repo');
      fireEvent.click(await screen.findByRole('button', { name: /^Use configuration:/ }));

      expect(remote()).toHaveValue('me@build-box');
    });

    // An empty list would leave Start disabled with no visible cause.
    it('keeps the current tools when the preset names none', async () => {
      mockBackend({ list_session_presets: [preset({ tools: '' })] });
      setup('/repo');
      fireEvent.click(await screen.findByRole('button', { name: /^Use configuration:/ }));
      expect(await screen.findByRole('button', { name: 'claude-code' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    });

    it('remembers the whole fan-out after the last target starts', async () => {
      const { onClose } = setup('/repo');
      fireEvent.change(prompt(), { target: { value: 'do the thing' } });
      fireEvent.change(branch(), { target: { value: 'attempt' } });

      fireEvent.click(start());

      await waitFor(() => expect(onClose).toHaveBeenCalled());
      expect(invokeMock).toHaveBeenCalledWith('record_session_preset', {
        preset: {
          scope: 'fanout',
          path: '/repo',
          tools: 'claude-code',
          branch: 'attempt',
          remote_host: null,
          prompt: 'do the thing',
        },
      });
    });

    // Remembering mid-loop would record a fan-out that never fully happened.
    it('remembers nothing when a target fails', async () => {
      let call = 0;
      invokeMock.mockImplementation((cmd: string) => {
        if (cmd === 'list_tool_capabilities') return Promise.resolve(TOOLS);
        if (cmd === 'list_session_presets') return Promise.resolve([]);
        if (cmd === 'list_remote_hosts') return Promise.resolve([]);
        if (cmd === 'list_remote_host_profiles') return Promise.resolve([]);
        call += 1;
        return call === 1
          ? Promise.resolve(session())
          : Promise.reject(new Error('fatal: index.lock exists'));
      });
      setup('/repo');
      fireEvent.click(await screen.findByRole('button', { name: 'codex' }));
      fireEvent.change(branch(), { target: { value: 'attempt' } });

      fireEvent.click(start());

      expect(await screen.findByText(/index.lock exists/)).toBeInTheDocument();
      expect(invokeMock.mock.calls.some(([cmd]) => cmd === 'record_session_preset')).toBe(false);
    });
  });

  describe('tool selection', () => {
    it('deselects a tool clicked a second time', async () => {
      setup();
      const claudeChip = await screen.findByRole('button', { name: 'claude-code' });
      expect(claudeChip).toHaveAttribute('aria-pressed', 'true');

      fireEvent.click(claudeChip);
      expect(claudeChip).toHaveAttribute('aria-pressed', 'false');
    });
  });

  describe('directory field', () => {
    it('takes a directory typed directly', async () => {
      setup();
      fireEvent.change(screen.getByRole('textbox', { name: 'Directory' }), {
        target: { value: '/typed/path' },
      });
      expect(screen.getByRole('textbox', { name: 'Directory' })).toHaveValue('/typed/path');
    });

    it('surfaces a picker failure instead of silently doing nothing', async () => {
      openMock.mockRejectedValue(new Error('dialog unavailable'));
      setup();

      fireEvent.click(screen.getByRole('button', { name: 'Browse…' }));
      expect(await screen.findByText(/dialog unavailable/)).toBeInTheDocument();
    });
  });

  describe('known hosts', () => {
    it('lists this install’s known remote hosts as datalist suggestions', async () => {
      mockBackend({ list_remote_hosts: ['build-box', 'gpu.example.com'] });
      setup();
      await waitFor(() =>
        expect(
          document.querySelector('#fanout-remote-host-suggestions option[value="build-box"]'),
        ).not.toBeNull(),
      );
    });
  });
});
