import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';

const invokeMock = vi.fn();
const openMock = vi.fn();
const homeDirMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));
vi.mock('@tauri-apps/api/path', () => ({ homeDir: () => homeDirMock() }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: (...args: unknown[]) => openMock(...args) }));

import NewSessionModal from './NewSessionModal';
import type { Session, ToolCapabilities } from '../types';

const SESSION = { id: 1, tool: 'claude', status: 'active' } as unknown as Session;

/**
 * A capability row with everything on, which a test then knocks holes in.
 * Mirrors `capabilities_for` in `commands::tools` — the picker is driven
 * entirely by this shape now, so the fixture is the contract.
 */
function caps(id: string, over: Partial<ToolCapabilities> = {}): ToolCapabilities {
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
    ...over,
  };
}

const ALL_TOOLS = ['claude-code', 'codex', 'copilot', 'opencode', 'pi', 'shibacode', 'shell'].map(
  (id) => caps(id),
);

/**
 * Route each command to a canned answer. `list_tool_capabilities` fires once on
 * mount and answers for every tool at once; a test overrides only the call it
 * is about.
 */
function mockBackend(overrides: Record<string, unknown> = {}) {
  const answers: Record<string, unknown> = {
    list_tool_capabilities: ALL_TOOLS,
    start_new_session: SESSION,
    start_worktree_session: SESSION,
    // Nothing remembered by default, so the picker renders nothing and every
    // existing case sees the modal it was written against.
    list_session_presets: [],
    record_session_preset: null,
    ...overrides,
  };
  invokeMock.mockImplementation((cmd: string) => {
    const answer = answers[cmd];
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  });
}

function setup(initialPath?: string) {
  const onClose = vi.fn();
  const onStart = vi.fn();
  render(<NewSessionModal initialPath={initialPath} onClose={onClose} onStart={onStart} />);
  return { onClose, onStart };
}

const startCalls = () => invokeMock.mock.calls.filter(([cmd]) => cmd === 'start_new_session');
const worktreeCalls = () =>
  invokeMock.mock.calls.filter(([cmd]) => cmd === 'start_worktree_session');
const worktreeToggle = () => screen.getByRole('checkbox', { name: /Start on a new branch/ });
const directory = () => screen.getByRole('textbox', { name: 'Directory' });

describe('NewSessionModal', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    openMock.mockReset();
    homeDirMock.mockReset();
    homeDirMock.mockResolvedValue('/Users/sam');
    mockBackend();
  });

  describe('the starting directory', () => {
    it('uses the path it was opened with', async () => {
      setup('/repos/shibaterm');
      await waitFor(() => expect(directory()).toHaveValue('/repos/shibaterm'));
      expect(homeDirMock).not.toHaveBeenCalled();
    });

    it('falls back to the home directory when opened unanchored', async () => {
      setup();
      await waitFor(() => expect(directory()).toHaveValue('/Users/sam'));
    });

    it('opens empty rather than failing when the home directory is unreadable', async () => {
      homeDirMock.mockRejectedValue(new Error('no home'));
      setup();
      await waitFor(() => expect(homeDirMock).toHaveBeenCalled());
      expect(directory()).toHaveValue('');
    });

    it('takes a directory from the native picker', async () => {
      openMock.mockResolvedValue('/picked/dir');
      setup('/repos/shibaterm');

      fireEvent.click(screen.getByRole('button', { name: 'Browse…' }));
      await waitFor(() => expect(directory()).toHaveValue('/picked/dir'));
    });

    it('leaves the field alone when the picker is cancelled', async () => {
      openMock.mockResolvedValue(null);
      setup('/repos/shibaterm');

      fireEvent.click(screen.getByRole('button', { name: 'Browse…' }));
      await waitFor(() => expect(openMock).toHaveBeenCalled());
      expect(directory()).toHaveValue('/repos/shibaterm');
    });

    it('surfaces a picker failure instead of silently doing nothing', async () => {
      openMock.mockRejectedValue(new Error('dialog unavailable'));
      setup('/repos/shibaterm');

      fireEvent.click(screen.getByRole('button', { name: 'Browse…' }));
      expect(await screen.findByText(/dialog unavailable/)).toBeInTheDocument();
    });
  });

  describe('tool availability', () => {
    it('marks a tool that is not on PATH without blocking it', async () => {
      mockBackend({
        list_tool_capabilities: ALL_TOOLS.map((c) =>
          c.id === 'codex' ? { ...c, available: false } : c,
        ),
      });
      setup('/repos/x');

      const codex = await screen.findByRole('button', { name: /codex/ });
      await waitFor(() => expect(codex).toHaveAttribute('data-unavailable', 'true'));
      expect(codex).toHaveAttribute('title', 'codex was not found on your PATH');

      // Selection is never blocked outright — the check can be stale, and a
      // user who knows better should be able to override it and read the error.
      fireEvent.click(codex);
      expect(codex).toHaveAttribute('aria-pressed', 'true');
    });

    // claude-code is the modal's opening default before this list resolves;
    // arming Start against a tool that isn't on this machine's PATH is
    // certain to fail, so real data should move the selection.
    it('defaults to the first available tool when claude-code is not on PATH', async () => {
      mockBackend({
        list_tool_capabilities: ALL_TOOLS.map((c) =>
          c.id === 'claude-code' ? { ...c, available: false } : c,
        ),
      });
      setup('/repos/x');

      // codex is next in ALL_TOOLS order and still available.
      const codex = await screen.findByRole('button', { name: /^codex/ });
      await waitFor(() => expect(codex).toHaveAttribute('aria-pressed', 'true'));
      expect(screen.getByRole('button', { name: /claude/ })).toHaveAttribute(
        'aria-pressed',
        'false',
      );
    });

    it('leaves claude-code selected when it is available', async () => {
      mockBackend();
      setup('/repos/x');
      const claude = await screen.findByRole('button', { name: /claude/ });
      await waitFor(() => expect(claude).toHaveAttribute('aria-pressed', 'true'));
    });

    // The default swap must not fight a deliberate pick that lands first.
    it('does not override a tool the user already chose', async () => {
      mockBackend({
        list_tool_capabilities: new Promise((resolve) =>
          setTimeout(
            () =>
              resolve(
                ALL_TOOLS.map((c) => (c.id === 'claude-code' ? { ...c, available: false } : c)),
              ),
            10,
          ),
        ),
      });
      setup('/repos/x');

      const shell = screen.getByRole('button', { name: /shell/ });
      fireEvent.click(shell);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(shell).toHaveAttribute('aria-pressed', 'true');
    });

    it('treats a failed capability lookup as fully available', async () => {
      mockBackend({ list_tool_capabilities: new Error('backend down') });
      setup('/repos/x');

      // Never falsely block a tool the user might be able to start, and never
      // invent a caveat about one we failed to ask about.
      await waitFor(() =>
        expect(screen.getByRole('button', { name: /claude/ })).not.toHaveAttribute(
          'data-unavailable',
        ),
      );
      expect(screen.queryByText('(not on PATH)')).not.toBeInTheDocument();
    });

    it('names the capabilities the selected tool lacks', async () => {
      // A gap is stated at the moment of choosing, not discovered later.
      mockBackend({
        list_tool_capabilities: ALL_TOOLS.map((c) =>
          c.id === 'claude-code' ? { ...c, tracks_usage: false, authoritative_state: false } : c,
        ),
      });
      setup('/repos/x');

      // The caveat paragraph, not the chip badge — both mention the token gap,
      // and only the paragraph carries the full list.
      const caveat = await screen.findByText(/no cost estimate and no budget enforcement/);
      expect(caveat).toHaveTextContent(/status is inferred from the screen/);
    });

    it('says nothing at all about a fully capable tool', async () => {
      // A caveat line under every tool is a line nobody reads, and the one that
      // matters then goes unread with it.
      mockBackend();
      setup('/repos/x');
      await screen.findByRole('button', { name: /claude/ });
      expect(screen.queryByText(/no token counts/)).not.toBeInTheDocument();
      expect(screen.queryByText(/status is inferred/)).not.toBeInTheDocument();
    });

    it('offers a tool declared in config that this build has no built-in for', async () => {
      // The user-visible half of the declarative registry: a `[[ai_tools]]`
      // entry reaches the picker with an accurate description of what it can do.
      mockBackend({
        list_tool_capabilities: [
          ...ALL_TOOLS,
          caps('gemini', {
            display_name: 'Gemini CLI',
            builtin: false,
            tracks_usage: false,
            authoritative_state: false,
            auto_titles: false,
            discoverable: false,
          }),
        ],
      });
      setup('/repos/x');

      const gemini = await screen.findByRole('button', { name: /Gemini CLI/ });
      fireEvent.click(gemini);
      expect(gemini).toHaveAttribute('aria-pressed', 'true');
      expect(
        await screen.findByText(/no cost estimate and no budget enforcement/),
      ).toBeInTheDocument();
    });
  });

  describe('starting', () => {
    it('starts the selected tool in the entered directory', async () => {
      const { onStart } = setup('  /repos/shibaterm  ');

      fireEvent.click(screen.getByRole('button', { name: /codex/ }));
      fireEvent.click(screen.getByRole('button', { name: 'Start' }));

      await waitFor(() => expect(onStart).toHaveBeenCalledWith(SESSION));
      expect(startCalls()[0][1]).toEqual({
        path: '/repos/shibaterm',
        tool: 'codex',
        // Explicit `null` rather than an absent key: the backend's parameter is
        // `Option<String>`, and an omitted argument and a null one must not be
        // two different spellings of "local".
        remoteHost: null,
      });
    });

    it('starts on Enter from the directory field', async () => {
      const { onStart } = setup('/repos/shibaterm');

      fireEvent.keyDown(directory(), { key: 'Enter' });
      await waitFor(() => expect(onStart).toHaveBeenCalled());
    });

    it('refuses a blank directory before reaching the backend', async () => {
      const { onStart } = setup('   ');

      fireEvent.click(screen.getByRole('button', { name: 'Start' }));

      expect(await screen.findByText('Please enter a directory path.')).toBeInTheDocument();
      expect(startCalls()).toEqual([]);
      expect(onStart).not.toHaveBeenCalled();
    });

    it('explains a missing binary rather than echoing the raw spawn error', async () => {
      mockBackend({ start_new_session: new Error('No such file or directory (os error 2)') });
      const { onStart } = setup('/repos/shibaterm');

      fireEvent.click(screen.getByRole('button', { name: 'Start' }));

      // Both the DB-row write and the caller's spawn can surface ENOENT-shaped
      // strings, so they route through one explainer. Matched on the full
      // explainer phrase, not a bare tool-name substring — the tool picker
      // already renders a "claude-code" button label at all times, which a
      // bare /claude/ match would find whether or not the explainer ran.
      expect(await screen.findByText(/claude-code not found on your PATH/)).toBeInTheDocument();
      expect(onStart).not.toHaveBeenCalled();
      // The button comes back so the user can fix the path and retry.
      await waitFor(() => expect(screen.getByRole('button', { name: 'Start' })).toBeEnabled());
    });

    it('starts once when Enter is pressed again while the start is in flight', async () => {
      let release!: (session: Session) => void;
      mockBackend({ start_new_session: new Promise<Session>((r) => (release = r)) });
      const { onStart } = setup('/repos/shibaterm');

      const dir = directory();
      fireEvent.keyDown(dir, { key: 'Enter' });
      fireEvent.keyDown(dir, { key: 'Enter' });
      fireEvent.keyDown(dir, { key: 'Enter' });

      // Key-repeat and a second Enter both land on an in-flight start; only the
      // first may create a session.
      expect(startCalls()).toHaveLength(1);
      release(SESSION);
      await waitFor(() => expect(onStart).toHaveBeenCalledTimes(1));
    });
  });

  describe('dismissal', () => {
    it('closes on Escape from the directory field', () => {
      const { onClose } = setup('/repos/x');

      fireEvent.keyDown(directory(), { key: 'Escape' });
      expect(onClose).toHaveBeenCalled();
    });

    it('closes on Cancel', () => {
      const { onClose } = setup('/repos/x');

      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(onClose).toHaveBeenCalled();
    });

    it('closes on a click that lands on the scrim itself', () => {
      const { onClose } = setup('/repos/x');

      fireEvent.click(screen.getByRole('presentation'));
      expect(onClose).toHaveBeenCalled();
    });

    it('ignores a click that merely bubbled up from inside the dialog', () => {
      const { onClose } = setup('/repos/x');

      // The `target === currentTarget` test is what makes clicking the panel's
      // own padding a no-op instead of a dismissal.
      fireEvent.click(screen.getByRole('dialog'));
      expect(onClose).not.toHaveBeenCalled();
    });
  });

  describe('worktree sessions', () => {
    // Creating a branch is not what "New Session" has always meant, so it has
    // to be asked for.
    it('starts an ordinary session while the toggle is off', async () => {
      setup('/repo');

      fireEvent.click(screen.getByRole('button', { name: 'Start' }));

      await waitFor(() => expect(startCalls()).toHaveLength(1));
      expect(worktreeCalls()).toHaveLength(0);
    });

    it('asks for a branch only once the toggle is on', () => {
      setup('/repo');
      expect(screen.queryByRole('textbox', { name: 'Branch name' })).toBeNull();

      fireEvent.click(worktreeToggle());

      expect(screen.getByRole('textbox', { name: 'Branch name' })).toBeInTheDocument();
    });

    it('routes to the worktree command with the branch it was given', async () => {
      const { onStart } = setup('/repo');
      fireEvent.click(worktreeToggle());
      fireEvent.change(screen.getByRole('textbox', { name: 'Branch name' }), {
        target: { value: '  fix/auth  ' },
      });

      fireEvent.click(screen.getByRole('button', { name: 'Start' }));

      await waitFor(() => expect(worktreeCalls()).toHaveLength(1));
      expect(worktreeCalls()[0][1]).toEqual({
        path: '/repo',
        // The canonical id, which is what the picker now sends: it comes from
        // the registry rather than a hardcoded literal, and it is what the
        // `sessions.tool` column stores. `Tool::from` accepts both spellings.
        tool: 'claude-code',
        branch: 'fix/auth',
        remoteHost: null,
      });
      expect(startCalls()).toHaveLength(0);
      await waitFor(() => expect(onStart).toHaveBeenCalledWith(SESSION));
    });

    // Sending an empty branch would create a session in a directory named after
    // nothing, or be refused by the backend a round-trip later.
    it('refuses to start with the toggle on and no branch', async () => {
      setup('/repo');
      fireEvent.click(worktreeToggle());

      fireEvent.click(screen.getByRole('button', { name: 'Start' }));

      expect(await screen.findByText(/enter a branch name/i)).toBeInTheDocument();
      expect(worktreeCalls()).toHaveLength(0);
    });

    // Every refusal the backend produces is already a sentence for the user;
    // the modal shows it where it shows every other start failure.
    it('shows the backend refusal verbatim', async () => {
      mockBackend({
        start_worktree_session: new Error('this folder is not inside a git repository'),
      });
      setup('/tmp');
      fireEvent.click(worktreeToggle());
      fireEvent.change(screen.getByRole('textbox', { name: 'Branch name' }), {
        target: { value: 'fix/auth' },
      });

      fireEvent.click(screen.getByRole('button', { name: 'Start' }));

      expect(await screen.findByText(/not inside a git repository/)).toBeInTheDocument();
    });
  });

  describe('remote sessions', () => {
    // `getByLabelText`, not `getByRole('textbox')`: the field carries a
    // `list=` of the hosts this install has used, and an input with a datalist
    // has the `combobox` role.
    const host = () => screen.getByLabelText('Remote host');

    it('sends the host and trims it', async () => {
      const { onStart } = setup('/srv/work');
      fireEvent.change(host(), { target: { value: '  me@build-box  ' } });

      fireEvent.click(screen.getByRole('button', { name: 'Start' }));

      await waitFor(() => expect(startCalls()).toHaveLength(1));
      expect(startCalls()[0][1]).toEqual({
        path: '/srv/work',
        tool: 'claude-code',
        remoteHost: 'me@build-box',
      });
      await waitFor(() => expect(onStart).toHaveBeenCalledWith(SESSION));
    });

    // Whitespace typed and deleted must not turn a local session into a remote
    // one addressed to a host called "".
    it('treats a whitespace-only host as local', async () => {
      setup('/repo');
      fireEvent.change(host(), { target: { value: '   ' } });

      fireEvent.click(screen.getByRole('button', { name: 'Start' }));

      await waitFor(() => expect(startCalls()).toHaveLength(1));
      expect(startCalls()[0][1]).toMatchObject({ remoteHost: null });
    });

    // The caveat is what makes the degradation visible *before* the choice
    // rather than inferred from an empty git panel afterwards.
    it('explains what a remote session gives up, only once a host is entered', async () => {
      setup('/srv/work');
      expect(screen.queryByText(/reached over ssh/)).toBeNull();

      fireEvent.change(host(), { target: { value: 'build-box' } });

      expect(await screen.findByText(/reached over ssh/)).toBeInTheDocument();
    });

    // A worktree on a remote host is `git worktree add` over ssh — the
    // backend now supports it, so the host rides along instead of being
    // refused here.
    it('combines a worktree with a remote host', async () => {
      setup('/repo');
      fireEvent.click(worktreeToggle());
      fireEvent.change(screen.getByRole('textbox', { name: 'Branch name' }), {
        target: { value: 'fix/auth' },
      });
      fireEvent.change(host(), { target: { value: 'build-box' } });

      fireEvent.click(screen.getByRole('button', { name: 'Start' }));

      await waitFor(() => expect(worktreeCalls()).toHaveLength(1));
      expect(worktreeCalls()[0][1]).toEqual({
        path: '/repo',
        tool: 'claude-code',
        branch: 'fix/auth',
        remoteHost: 'build-box',
      });
      expect(startCalls()).toHaveLength(0);
    });

    it('fills the host and directory from a saved profile', async () => {
      mockBackend({
        list_remote_host_profiles: [
          { nickname: 'GPU box', host: 'gpu.example.com', default_cwd: '/data/work' },
        ],
      });
      setup('/repo');
      fireEvent.change(await screen.findByLabelText('Saved remote host'), {
        target: { value: 'GPU box' },
      });

      expect(host()).toHaveValue('gpu.example.com');
      expect(directory()).toHaveValue('/data/work');
    });

    it('offers no picker when nothing is saved', async () => {
      setup('/repo');
      await waitFor(() => expect(host()).toBeInTheDocument());
      expect(screen.queryByLabelText('Saved remote host')).toBeNull();
    });
  });

  describe('remembered configurations', () => {
    const preset = (over: Record<string, unknown> = {}) => ({
      id: 1,
      scope: 'new',
      path: '/code/atlas',
      tools: 'codex',
      branch: null,
      remote_host: null,
      prompt: null,
      used_at: '2026-08-31T00:00:00Z',
      ...over,
    });

    it('fills every field from the preset that was picked', async () => {
      mockBackend({ list_session_presets: [preset({ branch: 'fix/auth' })] });
      setup('/repo');
      fireEvent.click(await screen.findByRole('button', { name: /^Use configuration:/ }));

      expect(directory()).toHaveValue('/code/atlas');
      expect(screen.getByRole('button', { name: 'codex' })).toHaveAttribute('aria-pressed', 'true');
      expect(worktreeToggle()).toBeChecked();
      expect(screen.getByRole('textbox', { name: 'Branch name' })).toHaveValue('fix/auth');
    });

    // This modal starts one session; a fan-out preset reaching this list would
    // otherwise silently lose every tool after the first.
    it('takes only the first tool of a multi-tool preset', async () => {
      mockBackend({ list_session_presets: [preset({ tools: 'codex,copilot' })] });
      setup('/repo');
      fireEvent.click(await screen.findByRole('button', { name: /^Use configuration:/ }));
      expect(screen.getByRole('button', { name: 'codex' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('button', { name: 'copilot' })).toHaveAttribute(
        'aria-pressed',
        'false',
      );
    });

    it('clears the worktree toggle for a preset that had no branch', async () => {
      mockBackend({ list_session_presets: [preset()] });
      setup('/repo');
      fireEvent.click(worktreeToggle());
      fireEvent.click(await screen.findByRole('button', { name: /^Use configuration:/ }));
      expect(worktreeToggle()).not.toBeChecked();
    });

    it('remembers a configuration once the session has actually started', async () => {
      setup('/repo');
      fireEvent.change(screen.getByLabelText('Remote host'), {
        target: { value: 'build-box' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Start' }));

      await waitFor(() =>
        expect(invokeMock).toHaveBeenCalledWith('record_session_preset', {
          preset: {
            scope: 'new',
            path: '/repo',
            tools: 'claude-code',
            branch: null,
            remote_host: 'build-box',
          },
        }),
      );
    });

    // A configuration that failed to start is not one to offer back.
    it('remembers nothing when the start fails', async () => {
      mockBackend({ start_new_session: new Error('ENOENT') });
      setup('/repo');
      fireEvent.click(screen.getByRole('button', { name: 'Start' }));
      await waitFor(() => expect(startCalls()).toHaveLength(1));
      expect(invokeMock.mock.calls.some(([cmd]) => cmd === 'record_session_preset')).toBe(false);
    });
  });

  describe('remote occupancy', () => {
    const host = () => screen.getByLabelText('Remote host');

    it('warns when someone is already working in that directory', async () => {
      mockBackend({
        check_remote_occupancy: [{ command: 'vim', pid: 4242 }],
      });
      setup('/srv/work');
      fireEvent.change(host(), { target: { value: 'build-box' } });

      expect(
        await screen.findByText(/Someone may already be working/, undefined, { timeout: 2000 }),
      ).toBeInTheDocument();
      expect(screen.getByText(/vim \(pid 4242\)/)).toBeInTheDocument();
    });

    it('stays silent when the occupancy check cannot be answered', async () => {
      mockBackend({ check_remote_occupancy: new Error('ssh unreachable') });
      setup('/srv/work');
      fireEvent.change(host(), { target: { value: 'build-box' } });

      await waitFor(
        () => expect(invokeMock).toHaveBeenCalledWith('check_remote_occupancy', expect.anything()),
        { timeout: 2000 },
      );
      expect(screen.queryByText(/Someone may already be working/)).toBeNull();
    });

    it('drops the warning once the host is cleared', async () => {
      mockBackend({ check_remote_occupancy: [{ command: 'vim', pid: 1 }] });
      setup('/srv/work');
      fireEvent.change(host(), { target: { value: 'build-box' } });
      await screen.findByText(/Someone may already be working/, undefined, { timeout: 2000 });

      fireEvent.change(host(), { target: { value: '' } });
      expect(screen.queryByText(/Someone may already be working/)).toBeNull();
    });
  });

  describe('directory field', () => {
    it('takes a directory typed directly', async () => {
      setup('/repo');
      fireEvent.change(directory(), { target: { value: '/typed/path' } });
      expect(directory()).toHaveValue('/typed/path');
    });
  });

  describe('known hosts and Enter-to-submit', () => {
    it('lists this install’s known remote hosts as datalist suggestions', async () => {
      mockBackend({ list_remote_hosts: ['build-box', 'gpu.example.com'] });
      setup('/repo');
      await waitFor(() =>
        expect(
          document.querySelector('#remote-host-suggestions option[value="build-box"]'),
        ).not.toBeNull(),
      );
    });

    it('starts on Enter in the branch field', async () => {
      const { onStart } = setup('/repo');
      fireEvent.click(worktreeToggle());
      const branch = screen.getByRole('textbox', { name: 'Branch name' });
      fireEvent.change(branch, { target: { value: 'fix/auth' } });
      fireEvent.keyDown(branch, { key: 'Enter' });

      await waitFor(() => expect(onStart).toHaveBeenCalledWith(SESSION));
    });

    it('starts on Enter in the remote host field', async () => {
      const { onStart } = setup('/repo');
      fireEvent.keyDown(screen.getByLabelText('Remote host'), { key: 'Enter' });

      await waitFor(() => expect(onStart).toHaveBeenCalledWith(SESSION));
    });
  });

  describe('auto accept', () => {
    const toggle = () => screen.getByRole('checkbox', { name: /Enable Auto Accept/ });
    const setCalls = () =>
      invokeMock.mock.calls.filter(([cmd]) => cmd === 'set_project_auto_accept');

    it('enables the project setting before starting, once confirmed', async () => {
      mockBackend({
        start_new_session: { ...SESSION, project_id: 7 },
        set_project_auto_accept: null,
      });
      const { onStart } = setup('/proj');
      fireEvent.click(toggle());
      fireEvent.click(screen.getByRole('button', { name: 'Enable for this project' }));
      expect(toggle()).toBeChecked();
      fireEvent.click(screen.getByRole('button', { name: 'Start' }));
      await waitFor(() => expect(onStart).toHaveBeenCalled());
      expect(setCalls()).toEqual([['set_project_auto_accept', { projectId: 7, enabled: true }]]);
    });

    it('stays off when the confirmation is cancelled', async () => {
      mockBackend();
      const { onStart } = setup('/proj');
      fireEvent.click(toggle());
      fireEvent.click(
        within(screen.getByRole('dialog', { name: 'Enable Auto Accept' })).getByRole('button', {
          name: 'Cancel',
        }),
      );
      expect(toggle()).not.toBeChecked();
      fireEvent.click(screen.getByRole('button', { name: 'Start' }));
      await waitFor(() => expect(onStart).toHaveBeenCalled());
      expect(setCalls()).toEqual([]);
    });
  });
});
