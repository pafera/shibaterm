import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { Session, SupportingTerminal } from '../types';

const h = vi.hoisted(() => ({
  terminals: [] as unknown[],
  projectSessions: [] as unknown[],
  failTerminalResume: false,
  resumeSessionDelayMs: 0,
  calls: [] as Array<{ cmd: string; args?: Record<string, unknown> }>,
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
    h.calls.push({ cmd, args });
    if (cmd === 'list_supporting_terminals') return h.terminals;
    if (cmd === 'list_sessions') return h.projectSessions;
    if (cmd === 'resume_supporting_terminal' && h.failTerminalResume) {
      throw new Error('pty spawn failed');
    }
    if (cmd === 'resume_session') {
      if (h.resumeSessionDelayMs > 0) {
        await new Promise((r) => setTimeout(r, h.resumeSessionDelayMs));
      }
      return { lost_conversation: false };
    }
    return undefined;
  }),
}));

import { useSidebarActions } from './useSidebarActions';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';

const session = (status: Session['status'], overrides: Partial<Session> = {}): Session => ({
  id: 1,
  project_id: 10,
  tool: 'claude-code',
  pane_id: null,
  pid: null,
  cwd: '/repos/x',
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

const terminal: SupportingTerminal = {
  id: 5,
  session_id: 1,
  pty_key: 'shell-5',
  label: 'zsh',
  created_at: '2026-01-01T00:00:00Z',
};

describe('useSidebarActions — resuming a session', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.calls = [];
    h.terminals = [];
    h.projectSessions = [];
    h.failTerminalResume = false;
    h.resumeSessionDelayMs = 0;
    useDomainStore.setState({ sessions: [], supportingTerminals: [], activeTabs: [] });
    useUiStore.setState({ activeTabId: null });
  });

  it('ignores a second resume for the same session while the first is in flight', async () => {
    // Double-clicking the resume button ran `resume_session` twice
    // concurrently; one attempt failing then abandoned the still-in-flight
    // one's claim on the tab's PTY buffer (see `ptyBuffers.test.ts`'s
    // "double-click resume" case). Guard resumeSession itself so the second
    // click is a no-op instead.
    h.resumeSessionDelayMs = 10;
    useDomainStore.setState({ sessions: [session('ended')] });
    const { result } = renderHook(() => useSidebarActions());

    await act(async () => {
      await Promise.all([
        result.current.resumeSession(session('ended')),
        result.current.resumeSession(session('ended')),
      ]);
    });

    expect(h.calls.filter((c) => c.cmd === 'resume_session').length).toBe(1);
  });

  it('opens the tab of a session that is already running, alongside its shells', async () => {
    // This tab used to be withheld: attaching to a live process gave an empty
    // xterm, because a pane can only show output that arrives after it mounts
    // and a tool at its prompt produces none. TerminalTab now repaints from the
    // backend's screen capture on attach, so the tab the user clicked is the
    // one they get.
    h.terminals = [terminal];
    useDomainStore.setState({ sessions: [session('waiting')] });
    const { result } = renderHook(() => useSidebarActions());

    await act(async () => {
      await result.current.resumeSession(session('waiting'));
    });

    expect(useDomainStore.getState().activeTabs).toContain(1);
    expect(useDomainStore.getState().activeTabs).toContain(-5);
    // Already running, so nothing is spawned for the session itself.
    expect(h.calls.map((c) => c.cmd)).not.toContain('resume_session');
  });

  it('resumes a dead session before opening its tab', async () => {
    useDomainStore.setState({ sessions: [session('ended')] });
    const { result } = renderHook(() => useSidebarActions());

    await act(async () => {
      await result.current.resumeSession(session('ended'));
    });

    expect(h.calls[0]).toEqual({ cmd: 'resume_session', args: { sessionId: 1 } });
    expect(useDomainStore.getState().activeTabs).toContain(1);
  });

  it('opens no tab when the resume fails', async () => {
    // The spawn is what the tab would be attached to; without it the tab is a
    // dead end the user cannot revive without closing it first.
    const { invoke } = await import('@tauri-apps/api/core');
    vi.mocked(invoke).mockRejectedValueOnce(new Error('claude: not found'));
    useDomainStore.setState({ sessions: [session('ended')] });
    const { result } = renderHook(() => useSidebarActions());

    await act(async () => {
      await result.current.resumeSession(session('ended'));
    });

    expect(useDomainStore.getState().activeTabs).toEqual([]);
  });

  it('opens the session tab but not a shell whose resume fails', async () => {
    // A shell tab with no process behind it is worse than a missing one: the
    // parent session is live, so the dead-session overlay never appears to
    // explain the blank pane and closing the tab is the only way out.
    h.terminals = [terminal];
    h.failTerminalResume = true;
    useDomainStore.setState({ sessions: [session('waiting')] });
    const { result } = renderHook(() => useSidebarActions());

    await act(async () => {
      await result.current.resumeSession(session('waiting'));
    });

    expect(useDomainStore.getState().activeTabs).toContain(1);
    expect(useDomainStore.getState().activeTabs).not.toContain(-5);
  });

  it('opens no tab when resuming a single terminal fails', async () => {
    h.failTerminalResume = true;
    useDomainStore.setState({ sessions: [session('waiting')], supportingTerminals: [terminal] });
    const { result } = renderHook(() => useSidebarActions());

    await act(async () => {
      await result.current.resumeTerminal(terminal);
    });

    expect(useDomainStore.getState().activeTabs).toEqual([]);
  });

  it('focuses the resumed session, not another session of the same project', async () => {
    // A project can have several sessions in the strip at once — every Claude
    // Code transcript in one directory is its own session row. Focusing "the
    // first tab for this project" landed on a sibling, and if that sibling was
    // a dormant restored tab, useLazyRestoreResume then spawned it too: one
    // click, two live tool processes for the project.
    const sibling = session('ended', { id: 2 });
    useDomainStore.setState({ sessions: [sibling, session('waiting')], activeTabs: [2] });
    const { result } = renderHook(() => useSidebarActions());

    await act(async () => {
      await result.current.resumeSession(session('waiting'));
    });

    expect(useUiStore.getState().activeTabId).toBe(1);
  });
});

describe('useSidebarActions — opening a favourite', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.calls = [];
    h.terminals = [];
    h.projectSessions = [];
    h.failTerminalResume = false;
    useDomainStore.setState({ sessions: [], supportingTerminals: [], activeTabs: [] });
    useUiStore.setState({ activeTabId: null });
  });

  it('scans, then resumes the latest activity even over an open dormant tab', async () => {
    // A resume leaves `started_at` frozen; `ended_at` tracks the transcript
    // tail, so it alone shows that 7 was worked on after 8 was created.
    const resumedLater = session('ended', {
      id: 7,
      started_at: '2026-01-01T00:00:00Z',
      ended_at: '2026-03-01 00:00:00',
    });
    const newerStart = session('ended', { id: 8, started_at: '2026-02-01T00:00:00Z' });
    const openOlder = session('ended', { id: 9, started_at: '2025-12-01T00:00:00Z' });
    h.projectSessions = [openOlder, newerStart, resumedLater];
    useDomainStore.setState({ sessions: [openOlder], activeTabs: [9] });
    const { result } = renderHook(() => useSidebarActions());

    await act(async () => {
      await result.current.openFavorite(10);
    });

    const cmds = h.calls.map((c) => c.cmd);
    expect(cmds.indexOf('scan_external_sessions_now')).toBeLessThan(cmds.indexOf('list_sessions'));
    expect(h.calls.filter((c) => c.cmd === 'resume_session').map((c) => c.args)).toEqual([
      { sessionId: 7 },
    ]);
  });

  it('falls back to the most recent session when the project has no open tab', async () => {
    const older = session('ended', { id: 7, started_at: '2026-01-01T00:00:00Z' });
    const newer = session('ended', { id: 8, started_at: '2026-02-01T00:00:00Z' });
    h.projectSessions = [older, newer];
    const { result } = renderHook(() => useSidebarActions());

    await act(async () => {
      await result.current.openFavorite(10);
    });

    expect(h.calls.filter((c) => c.cmd === 'resume_session').map((c) => c.args)).toEqual([
      { sessionId: 8 },
    ]);
  });
});
