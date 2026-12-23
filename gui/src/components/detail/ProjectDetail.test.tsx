import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor, fireEvent, within, act } from '@testing-library/react';

const invokeMock = vi.fn();
const openMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: (...args: unknown[]) => openMock(...args) }));

import ProjectDetail from './ProjectDetail';
import { resolveCloseConfirm } from '../../lib/confirmCloseSession';
import { useDomainStore } from '../../stores/domain';
import { useUiStore } from '../../stores/ui';
import {
  DEFAULT_APPEARANCE,
  DEFAULT_NOTIFICATIONS,
  DEFAULT_TRANSCRIPTS,
  type Project,
  type Session,
} from '../../types';

const project = (overrides: Partial<Project> = {}): Project => ({
  id: 10,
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
  ...overrides,
});

const session = (
  id: number,
  status: Session['status'],
  overrides: Partial<Session> = {},
): Session => ({
  id,
  project_id: 10,
  tool: 'claude-code',
  pane_id: null,
  pid: null,
  cwd: '/repos/shibaterm',
  bg_color: null,
  started_at: '2026-01-01T00:00:00Z',
  ended_at: null,
  status,
  external_id: null,
  title: null,
  exit_code: null,
  tab_position: 0,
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
  ...overrides,
});

/**
 * Route each command to a canned answer. Defaults cover the happy path; a test
 * overrides only the call it is about. `get_session_metrics` returns nothing so
 * `ProjectMetrics` stays out of the way of the queries below.
 */
function mockBackend(overrides: Record<string, unknown> = {}) {
  const answers: Record<string, unknown> = {
    list_sessions: [],
    get_session_metrics: null,
    delete_project: 77,
    delete_session: 88,
    list_supporting_terminals: [],
    resume_session: { lost_conversation: false },
    ...overrides,
  };
  invokeMock.mockImplementation((cmd: string) => {
    const answer = answers[cmd];
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  });
}

const callsTo = (cmd: string) => invokeMock.mock.calls.filter(([c]) => c === cmd);

/** A backend answer the test releases by hand, to hold a call in flight. */
function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

/** A shell tab under session `sessionId`, as `supportingTerminals` holds it. */
const terminal = (id: number, sessionId: number) => ({
  id,
  session_id: sessionId,
  pty_key: `t${id}`,
  label: 'zsh',
  created_at: '2026-01-01T00:00:00Z',
});

/** Wait past the initial `list_sessions` fetch so rows (if any) have landed. */
async function renderPanel(p: Project = project(), onNewSession?: (path?: string) => void) {
  render(<ProjectDetail project={p} onNewSession={onNewSession} />);
  await waitFor(() => expect(callsTo('list_sessions').length).toBeGreaterThan(0));
}

describe('ProjectDetail', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    openMock.mockReset();
    mockBackend();
    useDomainStore.setState({
      projects: [project()],
      sessions: [],
      activeTabs: [],
      supportingTerminals: [],
      appearance: DEFAULT_APPEARANCE,
      notifications: DEFAULT_NOTIFICATIONS,
      transcripts: DEFAULT_TRANSCRIPTS,
    });
    useUiStore.setState({ selection: { kind: 'none' }, pendingUndo: null, inAppNotifications: [] });
    // `Date` only, and frozen. Faking `setTimeout` too would stall `waitFor`,
    // and letting the fake clock advance (`shouldAdvanceTime`) buys nothing
    // once timers are real — it just makes `Date.now()` drift in 20ms steps
    // under the export assertion below, which pins an exact timestamp. That
    // failed whenever a slower run crossed a tick boundary.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-03-01T00:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('identifies the project and offers a new session rooted in its directory', async () => {
    const onNewSession = vi.fn();
    await renderPanel(project(), onNewSession);

    expect(screen.getByRole('region', { name: 'Project details: shibaterm' })).toBeInTheDocument();
    expect(screen.getByText('/repos/shibaterm')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'New session in shibaterm' }));
    // Seeding the path is the point — a New Session dialog that opens on the
    // last-used directory while a project is selected is asking to start work
    // in the wrong repo.
    expect(onNewSession).toHaveBeenCalledWith('/repos/shibaterm');
  });

  it('splits live sessions from ended ones and caps the ended tail', async () => {
    mockBackend({
      list_sessions: [
        session(1, 'active'),
        session(2, 'waiting'),
        ...Array.from({ length: 12 }, (_, i) => session(100 + i, 'ended')),
        session(200, 'crashed'),
      ],
    });
    await renderPanel();

    const live = await screen.findByRole('list', { name: 'Active sessions' });
    expect(within(live).getAllByRole('listitem')).toHaveLength(2);
    // Ended sessions are a tail, not a history view — the full list lives in
    // transcript search, so the panel must not grow without bound.
    const previous = screen.getByRole('list', { name: 'Previous sessions' });
    expect(within(previous).getAllByRole('listitem')).toHaveLength(10);
  });

  it('offers a fan-out rooted in its directory', async () => {
    const onFanOut = vi.fn();
    render(<ProjectDetail project={project()} onFanOut={onFanOut} />);
    await waitFor(() => expect(callsTo('list_sessions').length).toBeGreaterThan(0));

    fireEvent.click(screen.getByRole('button', { name: 'Fan out in shibaterm' }));
    expect(onFanOut).toHaveBeenCalledWith('/repos/shibaterm');
  });

  describe('deleting the project', () => {
    it('requires arming before the delete fires, and offers an undo after', async () => {
      await renderPanel();

      fireEvent.click(screen.getByRole('button', { name: 'Delete project shibaterm' }));
      expect(callsTo('delete_project')).toEqual([]);

      fireEvent.click(screen.getByRole('button', { name: 'Confirm delete project shibaterm' }));

      await waitFor(() => expect(callsTo('delete_project')).toHaveLength(1));
      expect(callsTo('delete_project')[0][1]).toEqual({ projectId: 10 });
      await waitFor(() => expect(useDomainStore.getState().projects).toEqual([]));
      // The panel is the content area; leaving the selection pointed at a row
      // that no longer exists is what the empty-state fallback exists to catch.
      expect(useUiStore.getState().selection).toEqual({ kind: 'none' });
      expect(useUiStore.getState().pendingUndo).toMatchObject({
        token: 77,
        label: 'Project "shibaterm"',
      });
    });

    it('backs out of the armed state on Cancel', async () => {
      await renderPanel();

      fireEvent.click(screen.getByRole('button', { name: 'Delete project shibaterm' }));
      fireEvent.click(screen.getByRole('button', { name: 'Cancel delete project' }));

      expect(screen.getByRole('button', { name: 'Delete project shibaterm' })).toBeInTheDocument();
      expect(callsTo('delete_project')).toEqual([]);
    });

    it('disarms when the delete fails, so a retry is a deliberate act', async () => {
      mockBackend({ delete_project: new Error('project is in use') });
      await renderPanel();

      fireEvent.click(screen.getByRole('button', { name: 'Delete project shibaterm' }));
      fireEvent.click(screen.getByRole('button', { name: 'Confirm delete project shibaterm' }));

      await screen.findByRole('button', { name: 'Delete project shibaterm' });
      expect(useDomainStore.getState().projects).toHaveLength(1);
      expect(useUiStore.getState().pendingUndo).toBeNull();
    });

    it('confirms by name before deleting a project whose sessions are still running', async () => {
      mockBackend({ list_sessions: [session(1, 'active'), session(2, 'waiting')] });
      await renderPanel();

      fireEvent.click(screen.getByRole('button', { name: 'Delete project shibaterm' }));
      fireEvent.click(screen.getByRole('button', { name: 'Confirm delete project shibaterm' }));

      // The delete tears down live PTYs, so it is gated behind the same
      // live-process confirm the close paths use — not the arm-click alone.
      await waitFor(() => expect(useUiStore.getState().pendingCloseConfirm).not.toBeNull());
      expect(callsTo('delete_project')).toEqual([]);
      expect(useUiStore.getState().pendingCloseConfirm?.label).toBe('2 running sessions');

      await act(async () => {
        resolveCloseConfirm(true);
      });

      await waitFor(() => expect(callsTo('delete_project')).toHaveLength(1));
    });

    it('keeps the project and disarms when the running-session confirm is declined', async () => {
      mockBackend({ list_sessions: [session(1, 'active')] });
      await renderPanel();

      fireEvent.click(screen.getByRole('button', { name: 'Delete project shibaterm' }));
      fireEvent.click(screen.getByRole('button', { name: 'Confirm delete project shibaterm' }));
      await waitFor(() => expect(useUiStore.getState().pendingCloseConfirm).not.toBeNull());
      expect(useUiStore.getState().pendingCloseConfirm?.label).toBe('1 running session');

      await act(async () => {
        resolveCloseConfirm(false);
      });

      expect(
        await screen.findByRole('button', { name: 'Delete project shibaterm' }),
      ).toBeInTheDocument();
      expect(callsTo('delete_project')).toEqual([]);
      expect(useDomainStore.getState().projects).toHaveLength(1);
    });

    it('names a running shell command when no session is live', async () => {
      mockBackend({
        list_sessions: [session(1, 'ended')],
        get_terminal_foreground_jobs: [
          { terminal_id: 5, command: 'npm test' },
          { terminal_id: 6, command: 'zsh' },
        ],
      });
      useDomainStore.setState({ supportingTerminals: [terminal(5, 1), terminal(6, 1)] });
      await renderPanel();
      await screen.findByRole('list', { name: 'Previous sessions' });

      fireEvent.click(screen.getByRole('button', { name: 'Delete project shibaterm' }));
      fireEvent.click(screen.getByRole('button', { name: 'Confirm delete project shibaterm' }));

      // An ended session's shell tab can still be running a build the delete
      // would kill; an idle prompt is not worth asking about.
      await waitFor(() => expect(useUiStore.getState().pendingCloseConfirm).not.toBeNull());
      expect(callsTo('get_terminal_foreground_jobs')[0][1]).toEqual({ terminalIds: [5, 6] });
      expect(useUiStore.getState().pendingCloseConfirm).toMatchObject({
        label: 'npm test',
        noun: 'terminal',
        sessionIds: [],
      });

      await act(async () => {
        resolveCloseConfirm(true);
      });
      await waitFor(() => expect(callsTo('delete_project')).toHaveLength(1));
    });

    it('names both the live session and the command running beside it', async () => {
      mockBackend({
        list_sessions: [session(1, 'active')],
        get_terminal_foreground_jobs: [{ terminal_id: 5, command: 'cargo build' }],
      });
      useDomainStore.setState({ supportingTerminals: [terminal(5, 1), terminal(9, 99)] });
      await renderPanel();
      await screen.findByRole('list', { name: 'Active sessions' });

      fireEvent.click(screen.getByRole('button', { name: 'Delete project shibaterm' }));
      fireEvent.click(screen.getByRole('button', { name: 'Confirm delete project shibaterm' }));

      await waitFor(() => expect(useUiStore.getState().pendingCloseConfirm).not.toBeNull());
      // Terminal 9 belongs to another project's session and is not asked about.
      expect(callsTo('get_terminal_foreground_jobs')[0][1]).toEqual({ terminalIds: [5] });
      expect(useUiStore.getState().pendingCloseConfirm).toMatchObject({
        label: '1 running session with cargo build',
        noun: 'session',
        sessionIds: [1],
      });

      await act(async () => {
        resolveCloseConfirm(false);
      });
    });

    it('sends one delete however often Confirm is pressed while it is in flight', async () => {
      const pending = deferred<number>();
      mockBackend({ delete_project: pending.promise });
      await renderPanel();

      fireEvent.click(screen.getByRole('button', { name: 'Delete project shibaterm' }));
      const confirm = screen.getByRole('button', { name: 'Confirm delete project shibaterm' });
      fireEvent.click(confirm);
      await waitFor(() => expect(callsTo('delete_project')).toHaveLength(1));
      fireEvent.click(confirm);

      await act(async () => pending.resolve(77));
      expect(callsTo('delete_project')).toHaveLength(1);
      expect(useUiStore.getState().pendingUndo).toMatchObject({ token: 77 });
    });

    it('drops an armed row when the selection moves to another project', async () => {
      const { rerender } = render(<ProjectDetail project={project()} />);
      await waitFor(() => expect(callsTo('list_sessions').length).toBeGreaterThan(0));
      fireEvent.click(screen.getByRole('button', { name: 'Delete project shibaterm' }));

      // An armed delete that survives navigation is a live trap: the confirm
      // button sits under the cursor labelled for a project the user has
      // already navigated away from.
      rerender(<ProjectDetail project={project({ id: 11, name: 'other' })} />);
      expect(screen.getByRole('button', { name: 'Delete project other' })).toBeInTheDocument();
    });
  });

  describe('session rows', () => {
    beforeEach(() => {
      // Session 1 is the ended one every test here drives; the live row exists
      // so the two lists are both populated, and runs a different tool so the
      // aria-labels stay distinguishable.
      mockBackend({
        list_sessions: [session(1, 'ended'), session(2, 'active', { tool: 'codex' })],
      });
    });

    it('resumes a session on a row click', async () => {
      await renderPanel();

      fireEvent.click(await screen.findByRole('button', { name: 'Resume session: claude-code' }));

      await waitFor(() => expect(callsTo('resume_session')).toHaveLength(1));
      expect(callsTo('resume_session')[0][1]).toEqual({ sessionId: 1, autoAcceptOverride: null });
      await waitFor(() => expect(useDomainStore.getState().activeTabs).toContain(1));
    });

    it('resumes with a one-off auto-accept override, leaving the project setting alone', async () => {
      await renderPanel();

      fireEvent.click(
        await screen.findByRole('button', {
          name: 'Resume with auto accept, this session only: claude-code',
        }),
      );

      // The one-off resume disables approvals for the whole new session, so it
      // names the grant and waits for a deliberate confirm rather than firing
      // on a mis-click.
      const dialog = await screen.findByRole('dialog', { name: 'Resume with Auto Accept' });
      expect(within(dialog).getByText('--dangerously-skip-permissions')).toBeInTheDocument();
      expect(callsTo('resume_session')).toEqual([]);

      fireEvent.click(within(dialog).getByRole('button', { name: 'Resume without approvals' }));

      await waitFor(() => expect(callsTo('resume_session')).toHaveLength(1));
      expect(callsTo('resume_session')[0][1]).toEqual({ sessionId: 1, autoAcceptOverride: true });
      // The durable project flag is what the project-scoped dialog guards; a
      // single-launch override must never touch it.
      expect(callsTo('set_project_auto_accept')).toEqual([]);
      expect(useDomainStore.getState().projects[0].auto_accept).toBe(false);
    });

    it('does not resume when the one-off auto-accept confirmation is dismissed', async () => {
      await renderPanel();

      fireEvent.click(
        await screen.findByRole('button', {
          name: 'Resume with auto accept, this session only: claude-code',
        }),
      );
      fireEvent.click(
        within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }),
      );

      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(callsTo('resume_session')).toEqual([]);
    });

    it('offers the one-off override only where it can change anything', async () => {
      mockBackend({
        list_sessions: [session(1, 'active'), session(3, 'ended', { tool: 'shell' })],
      });
      await renderPanel();
      await screen.findByRole('list', { name: 'Active sessions' });

      // A live process's flags are already fixed, and `shell` has no
      // auto-accept mechanism to grant in the first place.
      expect(
        screen.queryByRole('button', { name: /Resume with auto accept/ }),
      ).not.toBeInTheDocument();
    });

    it('deletes a session on the second icon click and offers an undo', async () => {
      await renderPanel();
      const row = await screen.findByRole('button', { name: 'Delete session: claude-code' });

      fireEvent.click(row);
      expect(callsTo('delete_session')).toEqual([]);

      fireEvent.click(screen.getByRole('button', { name: 'Confirm delete session: claude-code' }));

      await waitFor(() => expect(callsTo('delete_session')).toHaveLength(1));
      expect(useUiStore.getState().pendingUndo).toMatchObject({
        token: 88,
        label: 'Claude Code session',
      });
      // The row leaves optimistically: ended sessions live only in this list,
      // so nothing else would remove it.
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: 'Resume session: claude-code' })).toBeNull(),
      );
    });

    it('disarms rather than resuming when the body of an armed row is clicked', async () => {
      await renderPanel();
      fireEvent.click(await screen.findByRole('button', { name: 'Delete session: claude-code' }));

      fireEvent.click(screen.getByRole('button', { name: 'Resume session: claude-code' }));

      // Resuming out from under an armed confirm would leave the user staring
      // at a new tab wondering whether the delete went through.
      expect(callsTo('resume_session')).toEqual([]);
      expect(
        screen.getByRole('button', { name: 'Delete session: claude-code' }),
      ).toBeInTheDocument();
    });
  });

  describe('deleting a session', () => {
    it('asks before deleting a running session, and keeps it when declined', async () => {
      mockBackend({ list_sessions: [session(2, 'active', { tool: 'codex' })] });
      await renderPanel();

      fireEvent.click(await screen.findByRole('button', { name: 'Delete session: codex' }));
      fireEvent.click(screen.getByRole('button', { name: 'Confirm delete session: codex' }));

      await waitFor(() => expect(useUiStore.getState().pendingCloseConfirm).not.toBeNull());
      expect(useUiStore.getState().pendingCloseConfirm).toMatchObject({
        label: '1 running session',
        sessionIds: [2],
      });
      await act(async () => {
        resolveCloseConfirm(false);
      });

      expect(callsTo('delete_session')).toEqual([]);
      expect(screen.getByRole('button', { name: 'Delete session: codex' })).toBeInTheDocument();
    });

    it('keeps the row and reports the error when the delete fails', async () => {
      mockBackend({
        list_sessions: [session(1, 'ended')],
        delete_session: new Error('database is locked'),
      });
      await renderPanel();

      fireEvent.click(await screen.findByRole('button', { name: 'Delete session: claude-code' }));
      fireEvent.click(screen.getByRole('button', { name: 'Confirm delete session: claude-code' }));

      await waitFor(() =>
        expect(useUiStore.getState().inAppNotifications).toEqual([
          expect.objectContaining({ kind: 'error', title: 'Failed to delete session' }),
        ]),
      );
      expect(useUiStore.getState().pendingUndo).toBeNull();
      expect(
        screen.getByRole('button', { name: 'Resume session: claude-code' }),
      ).toBeInTheDocument();
    });

    it('sends one delete when the row is re-armed and confirmed while the first is in flight', async () => {
      const pending = deferred<number>();
      mockBackend({ list_sessions: [session(1, 'ended')], delete_session: pending.promise });
      await renderPanel();

      for (let round = 0; round < 2; round += 1) {
        fireEvent.click(await screen.findByRole('button', { name: 'Delete session: claude-code' }));
        fireEvent.click(
          screen.getByRole('button', { name: 'Confirm delete session: claude-code' }),
        );
        await waitFor(() => expect(callsTo('delete_session')).toHaveLength(1));
      }

      await act(async () => pending.resolve(88));
      expect(callsTo('delete_session')).toHaveLength(1);
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: 'Resume session: claude-code' })).toBeNull(),
      );
    });
  });

  describe('auto accept', () => {
    it('routes enabling through the confirmation that names the flag', async () => {
      mockBackend({ list_sessions: [session(1, 'ended')] });
      await renderPanel();

      fireEvent.click(await screen.findByRole('switch', { name: 'Auto Accept for shibaterm' }));

      const dialog = await screen.findByRole('dialog', { name: 'Enable Auto Accept' });
      expect(within(dialog).getByText('--dangerously-skip-permissions')).toBeInTheDocument();
      expect(callsTo('set_project_auto_accept')).toEqual([]);

      fireEvent.click(within(dialog).getByRole('button', { name: 'Enable for this project' }));
      await waitFor(() => expect(callsTo('set_project_auto_accept')).toHaveLength(1));
      expect(callsTo('set_project_auto_accept')[0][1]).toEqual({ projectId: 10, enabled: true });
    });

    it('leaves the setting alone when the confirmation is dismissed', async () => {
      await renderPanel();

      fireEvent.click(screen.getByRole('switch', { name: 'Auto Accept for shibaterm' }));
      fireEvent.click(
        within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }),
      );

      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(callsTo('set_project_auto_accept')).toEqual([]);
    });

    it('turns off immediately, because that is the safe direction', async () => {
      await renderPanel(project({ auto_accept: true }));

      fireEvent.click(screen.getByRole('switch', { name: 'Auto Accept for shibaterm' }));

      expect(screen.queryByRole('dialog')).toBeNull();
      await waitFor(() => expect(callsTo('set_project_auto_accept')).toHaveLength(1));
      expect(callsTo('set_project_auto_accept')[0][1]).toEqual({ projectId: 10, enabled: false });
    });

    it('reports a failed write and leaves the stored flag as it was', async () => {
      mockBackend({ set_project_auto_accept: new Error('db locked') });
      useDomainStore.setState({ projects: [project({ auto_accept: true })] });
      await renderPanel(project({ auto_accept: true }));

      fireEvent.click(screen.getByRole('switch', { name: 'Auto Accept for shibaterm' }));

      await waitFor(() =>
        expect(useUiStore.getState().inAppNotifications).toEqual([
          expect.objectContaining({ title: 'Failed to update Auto Accept' }),
        ]),
      );
      expect(useDomainStore.getState().projects[0].auto_accept).toBe(true);
    });

    it('sends one write when the switch is pressed again before the first lands', async () => {
      const pending = deferred<null>();
      mockBackend({ set_project_auto_accept: pending.promise });
      await renderPanel(project({ auto_accept: true }));

      const toggle = screen.getByRole('switch', { name: 'Auto Accept for shibaterm' });
      fireEvent.click(toggle);
      await waitFor(() => expect(callsTo('set_project_auto_accept')).toHaveLength(1));
      fireEvent.click(toggle);

      await act(async () => pending.resolve(null));
      expect(callsTo('set_project_auto_accept')).toHaveLength(1);
    });
  });

  describe('the inheritable tri-states', () => {
    it('names what "Default" currently resolves to for transcripts', async () => {
      await renderPanel();

      const group = screen.getByRole('radiogroup', { name: 'Record transcripts for shibaterm' });
      expect(within(group).getByRole('radio', { name: 'Default' })).toBeChecked();
      // Recording is on by default and nothing else in the UI says that raw
      // terminal output — including anything pasted into it — is written to disk.
      expect(
        screen.getByText(/anything typed or pasted into the terminal is in it/),
      ).toBeInTheDocument();
    });

    it('writes an explicit transcript override', async () => {
      await renderPanel();
      const group = screen.getByRole('radiogroup', { name: 'Record transcripts for shibaterm' });

      fireEvent.click(within(group).getByRole('radio', { name: 'Off' }));

      await waitFor(() => expect(callsTo('set_project_transcripts_enabled')).toHaveLength(1));
      expect(callsTo('set_project_transcripts_enabled')[0][1]).toEqual({
        projectId: 10,
        enabled: false,
      });
      expect(useDomainStore.getState().projects[0].transcripts_enabled).toBe(false);
    });

    it('reverts the optimistic transcript update when the write fails', async () => {
      mockBackend({ set_project_transcripts_enabled: new Error('disk full') });
      await renderPanel();
      const group = screen.getByRole('radiogroup', { name: 'Record transcripts for shibaterm' });

      fireEvent.click(within(group).getByRole('radio', { name: 'Off' }));

      // The highlighted choice has to be the one the DB holds, not the one
      // that was clicked — otherwise the panel reports recording as off while
      // output keeps landing on disk.
      await waitFor(() =>
        expect(useDomainStore.getState().projects[0].transcripts_enabled).toBeNull(),
      );
    });

    it.each([
      ['Mute', 'mute'],
      ['Finish', 'finish-only'],
      ['All', 'all'],
    ])('writes the %s notification scope', async (label, mode) => {
      await renderPanel();
      const group = screen.getByRole('radiogroup', { name: 'Notifications for shibaterm' });

      fireEvent.click(within(group).getByRole('radio', { name: label }));

      await waitFor(() => expect(callsTo('set_project_notifications')).toHaveLength(1));
      expect(callsTo('set_project_notifications')[0][1]).toEqual({ projectId: 10, mode });
      expect(useDomainStore.getState().projects[0].notifications_mode).toBe(mode);
    });

    // "Finish" alone does not distinguish itself from the global
    // `notify_on_finish` toggle, so each choice states what it actually does.
    it.each([
      ['mute' as const, /No notifications from this project/],
      ['finish-only' as const, /waiting-for-input prompts stay silent/],
      ['all' as const, /even if one of them is turned off globally/],
    ])('explains what the %s scope means', async (mode, hint) => {
      await renderPanel(project({ notifications_mode: mode }));

      const group = screen.getByRole('radiogroup', { name: 'Notifications for shibaterm' });
      expect(within(group).getAllByRole('radio', { checked: true })).toHaveLength(1);
      expect(screen.getByText(hint, { exact: false })).toBeInTheDocument();
    });

    it('spells out the inherited notification setting rather than implying it', async () => {
      useDomainStore.setState({
        notifications: { ...DEFAULT_NOTIFICATIONS, notify_on_waiting: false },
      });
      await renderPanel();

      // A tri-state whose inherited value is invisible is a setting you have to
      // leave the panel to understand.
      expect(
        screen.getByText(/Follows your global notification settings \(finished\)/),
      ).toBeInTheDocument();
    });

    it.each([
      [{ ...DEFAULT_NOTIFICATIONS, enabled: false }, 'notifications are off'],
      [
        { ...DEFAULT_NOTIFICATIONS, notify_on_finish: false, notify_on_waiting: false },
        'no notification kinds enabled',
      ],
    ])('says when the inherited setting delivers nothing (%#)', async (notifications, said) => {
      useDomainStore.setState({ notifications });
      await renderPanel();

      expect(
        screen.getByText(`Follows your global notification settings (${said}).`, { exact: false }),
      ).toBeInTheDocument();
    });

    it('reverts the optimistic notification update when the write fails', async () => {
      mockBackend({ set_project_notifications: new Error('db locked') });
      await renderPanel();
      const group = screen.getByRole('radiogroup', { name: 'Notifications for shibaterm' });

      fireEvent.click(within(group).getByRole('radio', { name: 'Mute' }));

      await waitFor(() =>
        expect(useDomainStore.getState().projects[0].notifications_mode).toBeNull(),
      );
    });
  });

  describe('terminal theme', () => {
    it('reports the inherited theme until the project overrides it', async () => {
      await renderPanel();

      expect(screen.getByText(/Using default/)).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Reset terminal theme to default' }),
      ).not.toBeInTheDocument();
    });

    it('sets and then clears the project override', async () => {
      await renderPanel(project({ terminal_theme: 'Dark' }));

      const swatch = screen.getByRole('radio', { name: 'Terminal theme: Dark' });
      expect(swatch).toBeChecked();
      // The selected swatch is the keyboard entry point for the group.
      expect(swatch).toHaveAttribute('tabindex', '0');

      fireEvent.click(screen.getByRole('button', { name: 'Reset terminal theme to default' }));
      await waitFor(() => expect(callsTo('update_project_terminal_theme')).toHaveLength(1));
      expect(callsTo('update_project_terminal_theme')[0][1]).toEqual({
        projectId: 10,
        theme: null,
      });
    });

    it('reverts the swatch when the theme write fails', async () => {
      mockBackend({ update_project_terminal_theme: new Error('nope') });
      await renderPanel();

      fireEvent.click(screen.getByRole('radio', { name: 'Terminal theme: Dark' }));

      await waitFor(() => expect(useDomainStore.getState().projects[0].terminal_theme).toBeNull());
    });
  });

  describe('bulk transcript export', () => {
    it('exports the chosen window into the directory the user picked', async () => {
      openMock.mockResolvedValue('/tmp/out');
      mockBackend({
        export_transcripts: {
          path: '/tmp/out/shibaterm-2026',
          exported: 3,
          skipped: 0,
          truncated: false,
        },
      });
      await renderPanel();

      const range = screen.getByRole('radiogroup', {
        name: 'Transcript export range for shibaterm',
      });
      fireEvent.click(within(range).getByRole('radio', { name: '7d' }));

      // The window is measured from the click, not from the render. A detail
      // panel left open overnight would otherwise export a range that ended
      // whenever it was opened, so move the clock in between and require the
      // bound to follow it.
      vi.setSystemTime(new Date('2026-03-05T00:00:00Z'));
      fireEvent.click(screen.getByRole('button', { name: 'Export transcripts for shibaterm' }));

      await waitFor(() => expect(callsTo('export_transcripts')).toHaveLength(1));
      expect(callsTo('export_transcripts')[0][1]).toEqual({
        dir: '/tmp/out',
        projectId: 10,
        tool: null,
        since: '2026-02-26T00:00:00.000Z',
        until: null,
      });
      // The backend names the subdirectory, so the panel has to report it or
      // the user is hunting for a folder they did not name.
      expect(
        await screen.findByText(/3 transcripts → \/tmp\/out\/shibaterm-2026/),
      ).toBeInTheDocument();
    });

    it('drops the lower bound entirely for the All range', async () => {
      openMock.mockResolvedValue('/tmp/out');
      mockBackend({
        export_transcripts: { path: '/tmp/out/x', exported: 1, skipped: 2, truncated: true },
      });
      await renderPanel();

      const range = screen.getByRole('radiogroup', {
        name: 'Transcript export range for shibaterm',
      });
      fireEvent.click(within(range).getByRole('radio', { name: 'All' }));
      fireEvent.click(screen.getByRole('button', { name: 'Export transcripts for shibaterm' }));

      await waitFor(() => expect(callsTo('export_transcripts')).toHaveLength(1));
      expect(callsTo('export_transcripts')[0][1]).toMatchObject({ since: null });
      // A gap in the folder is explained rather than left to be discovered.
      expect(
        await screen.findByText(
          /1 transcript → .* · 2 sessions had no stored transcript · stopped at the export limit/,
        ),
      ).toBeInTheDocument();
    });

    it('treats a cancelled directory picker as a no-op, not a failure', async () => {
      openMock.mockResolvedValue(null);
      await renderPanel();

      fireEvent.click(screen.getByRole('button', { name: 'Export transcripts for shibaterm' }));

      await waitFor(() => expect(openMock).toHaveBeenCalled());
      expect(callsTo('export_transcripts')).toEqual([]);
      expect(useUiStore.getState().inAppNotifications).toEqual([]);
    });
  });
});
