import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { Project, Session, SupportingTerminal } from '../types';

/**
 * Cmd+T, which is one decision: attach the new shell to a live session, or mint
 * a session for it.
 *
 * At 18% line coverage that decision was untested, and getting it wrong is
 * visible on every press — a shell that should have nested under the focused
 * session instead becomes its own project row in the sidebar, which is the
 * precise thing this hook exists to prevent.
 */

const h = vi.hoisted(() => ({
  spawned: [] as number[],
  spawnFails: false,
  invokes: [] as { cmd: string; args: unknown }[],
  startFails: false,
  homeFails: false,
  errors: [] as { title: string; body: unknown }[],
}));

vi.mock('./useSpawnShell', () => {
  const spawn = async (sessionId: number) => {
    if (h.spawnFails) throw new Error('shell: permission denied');
    h.spawned.push(sessionId);
    return -900;
  };
  return { useSpawnShell: () => spawn };
});

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string, args: unknown) => {
    h.invokes.push({ cmd, args });
    if (cmd === 'start_new_session') {
      if (h.startFails) throw new Error('no such directory');
      return session({ id: 500, tool: 'shell' });
    }
    return undefined;
  }),
}));

vi.mock('@tauri-apps/api/path', () => ({
  homeDir: async () => {
    if (h.homeFails) throw new Error('no home');
    return '/Users/alice';
  },
}));

vi.mock('../lib/notifications', () => ({
  notifyError: (title: string, body: unknown) => h.errors.push({ title, body }),
}));

import { useStartShellTab } from './useStartShellTab';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';

function project(overrides: Partial<Project> = {}): Project {
  return {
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
    ...overrides,
  };
}

function session(overrides: Partial<Session> = {}): Session {
  return {
    id: 100,
    project_id: 1,
    tool: 'claude-code',
    pane_id: null,
    pid: null,
    cwd: '/Users/alice/code/demo',
    bg_color: null,
    started_at: '2026-01-01T00:00:00Z',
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
    ...overrides,
  };
}

function terminal(id: number, sessionId: number): SupportingTerminal {
  return {
    id,
    session_id: sessionId,
    pty_key: `shell-${id}`,
    label: 'zsh',
    created_at: '2026-01-01T00:00:00Z',
  };
}

const startedSessions = () => h.invokes.filter((i) => i.cmd === 'start_new_session');

describe('useStartShellTab', () => {
  beforeEach(() => {
    h.spawned = [];
    h.spawnFails = false;
    h.invokes = [];
    h.startFails = false;
    h.homeFails = false;
    h.errors = [];
    useDomainStore.setState({ projects: [project()], sessions: [], supportingTerminals: [] });
    useUiStore.setState({ activeTabId: null, selection: { kind: 'none' } });
  });

  const press = (onNewSession = vi.fn(async () => {})) => {
    const { result } = renderHook(() => useStartShellTab(onNewSession));
    return { run: result.current, onNewSession };
  };

  /**
   * The default case, and the whole point: a supporting terminal nests under
   * its parent, so the Active-sessions pane stays one row per project.
   */
  it('attaches to the session behind the focused tab', async () => {
    useDomainStore.setState({ sessions: [session({ id: 100 }), session({ id: 101 })] });
    useUiStore.setState({ activeTabId: 100 });

    const { run } = press();
    await act(async () => run());

    expect(h.spawned).toEqual([100]);
    expect(startedSessions()).toEqual([]);
    // The parent is selected so the new tab is visible whatever was selected
    // before.
    expect(useUiStore.getState().selection).toEqual({ kind: 'session', id: 100 });
  });

  it('resolves the parent through a focused supporting terminal', async () => {
    useDomainStore.setState({
      sessions: [session({ id: 100 })],
      supportingTerminals: [terminal(5, 100)],
    });
    useUiStore.setState({ activeTabId: -5 });

    const { run } = press();
    await act(async () => run());

    expect(h.spawned).toEqual([100]);
  });

  /**
   * A focused tab whose session has ended is not a parent a supporting terminal
   * can hang off, so the search widens to the selected project rather than
   * attaching to a dead session.
   */
  it('skips an ended focused session and takes a live one from the same project', async () => {
    useDomainStore.setState({
      sessions: [session({ id: 100, status: 'ended' }), session({ id: 101, status: 'waiting' })],
    });
    useUiStore.setState({ activeTabId: 100, selection: { kind: 'project', id: 1 } });

    const { run } = press();
    await act(async () => run());

    expect(h.spawned).toEqual([101]);
  });

  /**
   * The bootstrap case: no live session anywhere to attach to. The new session
   * legitimately becomes the project's first row, and the next press nests
   * under it.
   */
  it('mints a shell session in the selected project when nothing is live', async () => {
    useDomainStore.setState({ sessions: [session({ id: 100, status: 'ended' })] });
    useUiStore.setState({ selection: { kind: 'project', id: 1 } });

    const { run, onNewSession } = press();
    await act(async () => run());

    expect(h.spawned).toEqual([]);
    expect(startedSessions()).toEqual([
      { cmd: 'start_new_session', args: { path: '/Users/alice/code/demo', tool: 'shell' } },
    ]);
    expect(onNewSession).toHaveBeenCalledTimes(1);
  });

  it('falls back to the home directory when nothing is selected', async () => {
    const { run } = press();
    await act(async () => run());

    expect(startedSessions()).toEqual([
      { cmd: 'start_new_session', args: { path: '/Users/alice', tool: 'shell' } },
    ]);
  });

  /** An unresolvable home is not a reason to refuse; the backend decides. */
  it('still asks with an empty path when the home directory cannot be resolved', async () => {
    h.homeFails = true;
    const { run } = press();
    await act(async () => run());

    expect(startedSessions()).toEqual([
      { cmd: 'start_new_session', args: { path: '', tool: 'shell' } },
    ]);
  });

  it('reports a failed attach instead of failing silently', async () => {
    h.spawnFails = true;
    useDomainStore.setState({ sessions: [session({ id: 100 })] });
    useUiStore.setState({ activeTabId: 100 });

    const { run } = press();
    await act(async () => run());

    expect(h.errors).toHaveLength(1);
    expect(h.errors[0].title).toBe('Failed to start shell');
    // The selection is untouched: nothing was attached, so pinning the project
    // would claim something happened.
    expect(useUiStore.getState().selection).toEqual({ kind: 'none' });
  });

  it('reports a failed bootstrap and does not call the follow-up', async () => {
    h.startFails = true;
    const { run, onNewSession } = press();
    await act(async () => run());

    expect(h.errors).toHaveLength(1);
    expect(h.errors[0].title).toBe('Failed to start shell');
    expect(onNewSession).not.toHaveBeenCalled();
  });

  /**
   * The callback is handed to a keydown listener that registers once, so it has
   * to stay stable — and still call the *current* follow-up, not the one it was
   * created with.
   */
  it('keeps one identity while calling the latest follow-up', async () => {
    const first = vi.fn(async () => {});
    const second = vi.fn(async () => {});
    const { result, rerender } = renderHook(({ cb }) => useStartShellTab(cb), {
      initialProps: { cb: first },
    });
    const run = result.current;
    rerender({ cb: second });
    expect(result.current).toBe(run);

    await act(async () => run());
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });
});
