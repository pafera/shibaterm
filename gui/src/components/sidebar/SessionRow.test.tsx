import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within, act } from '@testing-library/react';
import SessionRow from './SessionRow';
import { useDomainStore } from '../../stores/domain';
import { useUiStore } from '../../stores/ui';
import { Project, Session, SessionActivity, SessionStatus, SupportingTerminal } from '../../types';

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

const session = (status: SessionStatus, overrides: Partial<Session> = {}): Session => ({
  id: 7,
  project_id: 1,
  tool: 'claude-code',
  pane_id: null,
  pid: null,
  cwd: '/x',
  bg_color: null,
  started_at: '2026-01-01T00:00:00Z',
  ended_at: null,
  status,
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
  ...overrides,
});

const terminal = (overrides: Partial<SupportingTerminal> = {}): SupportingTerminal => ({
  id: 5,
  session_id: 7,
  pty_key: 'shell-5',
  label: 'zsh',
  created_at: '2026-01-01T00:00:00Z',
  ...overrides,
});

type Overrides = {
  status?: SessionStatus;
  dormant?: boolean;
  progress?: string;
  activity?: SessionActivity;
  session?: Session;
  project?: Project;
  displayTool?: Session['tool'];
  showPath?: boolean;
  unread?: boolean;
  selected?: boolean;
  terminals?: SupportingTerminal[];
  checked?: boolean;
};

const renderRow = (overrides: Overrides = {}) => {
  const handlers = {
    onResume: vi.fn(),
    onClose: vi.fn(),
    onResumeTerminal: vi.fn(),
    onCloseTerminal: vi.fn(),
    onToggleChecked: vi.fn(),
  };
  const row = overrides.session ?? session(overrides.status ?? 'active');
  // Progress, activity and the unread flag are selected from the store per row
  // rather than passed down (see the comment on `SessionRow`), so the fixture
  // for them goes into the store, keyed by the id of the session being rendered.
  useDomainStore.setState((s) => ({
    progressBySession:
      overrides.progress === undefined
        ? s.progressBySession
        : { ...s.progressBySession, [row.id]: overrides.progress },
    activityBySession:
      overrides.activity === undefined
        ? s.activityBySession
        : { ...s.activityBySession, [row.id]: overrides.activity },
    unreadSessions: overrides.unread ? { ...s.unreadSessions, [row.id]: true as const } : {},
  }));
  const result = render(
    // The real parent is a `role="list"`; supplying one keeps the row's own
    // `role="listitem"` valid so `getAllByRole('listitem')` means what it says.
    <div role="list">
      <SessionRow
        session={row}
        project={'project' in overrides ? overrides.project : project}
        dormant={overrides.dormant ?? false}
        displayTool={overrides.displayTool ?? 'claude-code'}
        showPath={overrides.showPath ?? false}
        selected={overrides.selected ?? false}
        checked={overrides.checked ?? false}
        terminals={overrides.terminals ?? []}
        {...handlers}
      />
    </div>,
  );
  return { ...result, handlers };
};

/**
 * `TerminalRow` selects its own foreground command out of the store rather than
 * receiving the whole record, so the fixture goes there.
 */
const setActiveProcess = (terminalId: number, name: string | null) => {
  useDomainStore.setState((s) => ({
    terminalActiveProcesses: { ...s.terminalActiveProcesses, [terminalId]: name },
  }));
};

describe('SessionRow', () => {
  beforeEach(() => {
    useDomainStore.setState({
      terminalActiveProcesses: {},
      progressBySession: {},
      activityBySession: {},
      unreadSessions: {},
    });
  });

  it('reports what a mid-turn session is running', () => {
    renderRow({ activity: { kind: 'running_tool', detail: 'Bash: cargo test' } });
    expect(screen.getByText('⚙ Bash: cargo test')).toBeTruthy();
  });

  // The badge exists to say how long a session has been hung, and the row is
  // memoised with nothing ticking it — so the duration has to come from the
  // shared clock, not from `Date.now()` at render time.
  it('advances the stuck duration on its own', () => {
    vi.useFakeTimers();
    try {
      useDomainStore.setState({ stuckSince: { 7: Date.now() - 120_000 } });
      renderRow();
      expect(screen.getByText(/stuck/)).toHaveTextContent('stuck 2m');

      act(() => {
        vi.advanceTimersByTime(10 * 60_000);
      });

      expect(screen.getByText(/stuck/)).toHaveTextContent('stuck 12m');
    } finally {
      vi.useRealTimers();
    }
  });

  // The row is quiet unless something is happening: a permanent line under
  // every idle row would make a line appearing mean nothing.
  it('says nothing under an idle session', () => {
    const { container } = renderRow({
      status: 'waiting',
      activity: { kind: 'awaiting_input', detail: 'Delete the old migration?' },
    });
    expect(container.textContent).not.toContain('Delete the old migration?');
    expect(container.textContent).not.toContain('waiting for your reply');
  });

  // A dormant row is the resting state of a restored app, so a visible "not
  // running" label would sit under nearly every row from launch. The cue lives
  // in the accessible name instead, where it is consulted rather than ambient.
  it('shows no "not running" text on a dormant row, but keeps it in the accessible name', () => {
    const { container } = renderRow({ status: 'ended', dormant: true });
    expect(container.textContent).not.toContain('not running');
    expect(screen.getByRole('button', { name: /not running/ })).toBeTruthy();
  });

  // The dot is the answer to "which of these quiet rows is done?", so it has to
  // reach a screen reader too — as part of the row's name, not as a second
  // labelled element competing with the status glyph beside it.
  it('marks an unread row visibly and in its accessible name', () => {
    const { container } = renderRow({ status: 'waiting', unread: true });

    expect(container.querySelector('[class*="unreadDot"]')).toBeTruthy();
    expect(screen.getByRole('button', { name: /unread$/ })).toBeTruthy();
  });

  it('carries no unread cue when the row has been seen', () => {
    const { container } = renderRow({ status: 'waiting' });

    expect(container.querySelector('[class*="unreadDot"]')).toBeNull();
    expect(screen.queryByRole('button', { name: /unread/ })).toBeNull();
  });

  it('names the row by project and tool, and the status glyph in words', () => {
    renderRow();

    expect(screen.getByText('shibaterm — Claude Code')).toBeInTheDocument();
    // The dot is a colour and a character; neither carries meaning on its own.
    expect(screen.getByLabelText('Status: Active')).toBeInTheDocument();
  });

  it('falls back to "Unknown" for a session whose project the store has lost', () => {
    renderRow({ project: undefined });
    expect(screen.getByText('Unknown — Claude Code')).toBeInTheDocument();
  });

  it('relabels a shell row with the AI tool running inside it', () => {
    renderRow({ session: session('active', { tool: 'shell' }), displayTool: 'codex' });

    expect(screen.getByText('shibaterm — Codex')).toBeInTheDocument();
    // The accessible name keeps the session's own tool: it is what the close
    // button acts on, and relabelling both would hide which row is a shell.
    expect(screen.getByRole('button', { name: 'shibaterm, shell session, active' })).toBeTruthy();
  });

  it('shows the parent directory only when the project name is ambiguous', () => {
    expect(renderRow({ showPath: true }).container.textContent).toContain('/repos');
  });

  it('omits the parent directory when the name stands alone', () => {
    expect(renderRow().container.textContent).not.toContain('/repos');
  });

  it('shows the git branch the session started on', () => {
    renderRow({ session: session('active', { git_branch: 'feature/pty-flow' }) });
    expect(screen.getByText('⑂ feature/pty-flow')).toBeInTheDocument();
  });

  it('shows no branch line outside a git worktree', () => {
    expect(renderRow().container.textContent).not.toContain('⑂');
  });

  it('appends the title the tool reported for the session', () => {
    renderRow({ session: session('active', { title: 'refactor the pty manager' }) });
    expect(screen.getByText('refactor the pty manager')).toBeInTheDocument();
  });

  it('falls back to the scraped spinner when the tool names no call', () => {
    renderRow({ progress: '· Determining… (16s)' });
    expect(screen.getByLabelText('Activity: · Determining… (16s)')).toBeInTheDocument();
  });

  it.each([
    ['resume', 'shibaterm, claude-code session, active', 'onResume' as const],
    ['close', 'Close session: claude-code', 'onClose' as const],
  ])('routes the %s affordance to its handler', (_label, name, handler) => {
    const { handlers } = renderRow();

    fireEvent.click(screen.getByRole('button', { name }));
    expect(handlers[handler]).toHaveBeenCalledTimes(1);
  });

  describe('missing transcript', () => {
    beforeEach(() => {
      useUiStore.setState({ inAppNotifications: [] });
    });

    it('badges a row whose transcript is gone', () => {
      renderRow({
        session: session('ended', { transcript_missing: true, pending_approval: null }),
      });
      expect(screen.getByText('⚠ transcript gone')).toBeInTheDocument();
    });

    it('carries no badge for an ordinary row', () => {
      renderRow();
      expect(screen.queryByText('⚠ transcript gone')).toBeNull();
    });

    // The click must not reach the tool: it would fail with no ShibaTerm
    // message, or (for Claude Code) silently start a blank session instead
    // of the one the user meant to resume.
    it('explains itself instead of resuming', () => {
      const { handlers } = renderRow({
        session: session('ended', { transcript_missing: true, pending_approval: null }),
      });

      fireEvent.click(screen.getByRole('button', { name: /transcript is gone/ }));

      expect(handlers.onResume).not.toHaveBeenCalled();
      const notifications = useUiStore.getState().inAppNotifications;
      expect(notifications).toHaveLength(1);
      expect(notifications[0]).toMatchObject({ kind: 'error', title: 'Transcript is gone' });
    });

    it('still resumes an ordinary row', () => {
      const { handlers } = renderRow();
      fireEvent.click(
        screen.getByRole('button', { name: 'shibaterm, claude-code session, active' }),
      );
      expect(handlers.onResume).toHaveBeenCalledTimes(1);
    });
  });

  describe('supporting terminals', () => {
    it('nests each terminal under the session that owns it', () => {
      const { handlers } = renderRow({
        terminals: [terminal(), terminal({ id: 6, label: 'vite' })],
      });

      const list = screen.getByRole('list', { name: 'Terminals for shibaterm — claude-code' });
      expect(within(list).getAllByRole('listitem')).toHaveLength(2);

      fireEvent.click(screen.getByRole('button', { name: 'Resume terminal: vite' }));
      expect(handlers.onResumeTerminal).toHaveBeenCalledWith(expect.objectContaining({ id: 6 }));

      fireEvent.click(screen.getByRole('button', { name: 'Close terminal: zsh' }));
      expect(handlers.onCloseTerminal).toHaveBeenCalledWith(5);
    });

    it('marks a terminal running something other than its own shell', () => {
      setActiveProcess(5, 'vim');
      renderRow({ terminals: [terminal()] });
      expect(screen.getByLabelText('Running: vim')).toBeInTheDocument();
      expect(screen.getByText('running vim')).toBeInTheDocument();
    });

    it.each([
      ['the shell itself', 'zsh'],
      ['nothing', null],
    ])('stays quiet when a terminal is running %s', (_label, process) => {
      // "Busy" has to mean something, so the dot appears only for a foreground
      // command the user did not get for free with the shell.
      setActiveProcess(5, process);
      renderRow({ terminals: [terminal()] });
      expect(screen.queryByLabelText(/^Running:/)).not.toBeInTheDocument();
    });
  });
});

describe('attention markers', () => {
  it('shows a session blocked on approval, with what it wants to run', () => {
    renderRow({ session: session('waiting', { pending_approval: 'Bash: rm -rf build' }) });
    expect(screen.getByLabelText('Status: Needs approval')).toHaveTextContent('▲');
    expect(screen.getByText('Approve? Bash: rm -rf build')).toBeInTheDocument();
  });

  it('badges a stuck session with how long its transcript has been silent', () => {
    useDomainStore.setState({ stuckSince: { 7: Date.now() - 12 * 60_000 } });
    renderRow({ status: 'active' });
    expect(screen.getByText(/stuck 12m/)).toBeInTheDocument();
    act(() => useDomainStore.setState({ stuckSince: {} }));
  });
});

describe('SessionRow context size', () => {
  const row = () => (
    <SessionRow
      session={session('active')}
      project={project}
      dormant={false}
      displayTool="claude-code"
      showPath={false}
      selected={false}
      checked={false}
      terminals={[]}
      onResume={vi.fn()}
      onToggleChecked={vi.fn()}
      onClose={vi.fn()}
      onResumeTerminal={vi.fn()}
      onCloseTerminal={vi.fn()}
    />
  );
  beforeEach(() => useDomainStore.setState({ contextBySession: {} }));

  it('shows tokens alone when the window is unknown', () => {
    useDomainStore.getState().updateSessionContext(7, { tokens: 142_000 });
    render(row());
    expect(screen.getByTitle('Context in use')).toHaveTextContent(/^142k$/);
  });

  it('adds the percentage when the window is known', () => {
    useDomainStore.getState().updateSessionContext(7, { tokens: 142_000, context_window: 200_000 });
    render(row());
    expect(screen.getByTitle('Context in use')).toHaveTextContent(/^142k · 71%$/);
  });

  it('drops the value when the session ends', () => {
    useDomainStore.setState({ sessions: [session('active')] });
    useDomainStore.getState().updateSessionContext(7, { tokens: 142_000 });
    useDomainStore.getState().updateSessionStatus(7, 'ended');
    expect(useDomainStore.getState().contextBySession[7]).toBeUndefined();
  });
});
