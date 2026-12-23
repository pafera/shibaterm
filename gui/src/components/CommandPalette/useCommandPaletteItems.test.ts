import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { DEFAULT_APPEARANCE, Project, RecentProjectEntry, Session } from '../../types';

/**
 * The wiring layer, which decides what every palette command *does*.
 *
 * Its pure sibling `buildPaletteItems` was well covered and this file was at
 * zero, which left the two decisions that only live here — when the fork item is
 * offered, and when the recent-projects list is refetched — asserted by nothing.
 * Both are about *edges*: the fork probe is a round trip whose answer can arrive
 * after the palette closed, and the recent list is fetched on the open→true edge
 * specifically so a stale cache is not shown across re-opens.
 */

const h = vi.hoisted(() => ({
  /** Every `invoke` the hook makes, in order. */
  calls: [] as { cmd: string; args: unknown }[],
  recentProjects: [] as RecentProjectEntry[],
  /** What `can_fork_session` answers, or a promise the test resolves by hand. */
  canFork: false as boolean | 'hang',
  releaseFork: undefined as undefined | ((ok: boolean) => void),
  forkProbeRejects: false,
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string, args?: unknown) => {
    h.calls.push({ cmd, args });
    if (cmd === 'list_recent_projects') return h.recentProjects;
    if (cmd === 'can_fork_session') {
      if (h.forkProbeRejects) throw new Error('no resume spec');
      if (h.canFork === 'hang') {
        return new Promise((resolve) => {
          h.releaseFork = (ok: boolean) => resolve(ok);
        });
      }
      return h.canFork;
    }
    // The history search runs on the same boundary; nothing here is about it.
    if (cmd === 'search_transcripts') return [];
    if (cmd === 'search_conversations') return { hits: [], index_available: true };
    return undefined;
  }),
}));

import { useCommandPaletteItems } from './useCommandPaletteItems';
import { useDomainStore } from '../../stores/domain';
import { useUiStore } from '../../stores/ui';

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

const handlers = () => ({
  onOpenSettings: vi.fn(),
  onNewSession: vi.fn(),
  onFanOut: vi.fn(),
  onShowTutorial: vi.fn(),
  onStartTour: vi.fn(),
  onSearchHistory: vi.fn(),
  onSearchFailedThisWeek: vi.fn(),
  onFork: vi.fn(),
  onSplitPane: vi.fn(),
  onOpenPromptTemplates: vi.fn(),
  onOpenBroadcast: vi.fn(),
});

const ids = (items: { id: string }[]) => items.map((i) => i.id);

describe('useCommandPaletteItems', () => {
  beforeEach(() => {
    h.calls = [];
    h.recentProjects = [];
    h.canFork = false;
    h.releaseFork = undefined;
    h.forkProbeRejects = false;
    useDomainStore.setState({
      projects: [project()],
      sessions: [session()],
      supportingTerminals: [],
      activeTabs: [100],
      favoriteProjectIds: [],
      appearance: DEFAULT_APPEARANCE,
    });
    useUiStore.setState({ activeTabId: 100, splitPanes: [] });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  const cmd = (cmdName: string) => h.calls.filter((c) => c.cmd === cmdName);

  it('asks for nothing at all while the palette is closed', () => {
    renderHook(() => useCommandPaletteItems({ open: false, query: '', ...handlers() }));
    expect(cmd('list_recent_projects')).toHaveLength(0);
    expect(cmd('can_fork_session')).toHaveLength(0);
  });

  it('fetches the recent projects once per open, not once per keystroke', async () => {
    h.recentProjects = [
      {
        project: project({ id: 7, name: 'other' }),
        latest_session: session({ id: 700, project_id: 7 }),
        last_active_at: '2026-01-01T00:00:00Z',
      },
    ];
    const { result, rerender } = renderHook(
      ({ query }) => useCommandPaletteItems({ open: true, query, ...handlers() }),
      { initialProps: { query: '' } },
    );

    await waitFor(() => expect(ids(result.current)).toContain('recent:7'));
    expect(cmd('list_recent_projects')).toHaveLength(1);

    rerender({ query: 'de' });
    rerender({ query: 'dem' });
    expect(cmd('list_recent_projects')).toHaveLength(1);
  });

  it('refetches on the next open so a stale list is never shown twice', async () => {
    const { rerender } = renderHook(
      ({ open }) => useCommandPaletteItems({ open, query: '', ...handlers() }),
      { initialProps: { open: true } },
    );
    await waitFor(() => expect(cmd('list_recent_projects')).toHaveLength(1));
    rerender({ open: false });
    rerender({ open: true });
    await waitFor(() => expect(cmd('list_recent_projects')).toHaveLength(2));
  });

  /**
   * Which tools can fork is a property of the resume spec, so the item is
   * offered only after the backend says yes — never derived from the tool name
   * here, and never shown optimistically and then failed.
   */
  it('offers the fork item only when the backend says the session can fork', async () => {
    h.canFork = true;
    const { result } = renderHook(() =>
      useCommandPaletteItems({ open: true, query: '', ...handlers() }),
    );
    await waitFor(() => expect(ids(result.current)).toContain('command:fork-session'));
  });

  it('hides the fork item when the backend says no', async () => {
    h.canFork = false;
    const { result } = renderHook(() =>
      useCommandPaletteItems({ open: true, query: '', ...handlers() }),
    );
    await waitFor(() => expect(cmd('can_fork_session')).toHaveLength(1));
    expect(ids(result.current)).not.toContain('command:fork-session');
  });

  it('hides the fork item when the probe fails rather than offering an action that cannot run', async () => {
    h.forkProbeRejects = true;
    const { result } = renderHook(() =>
      useCommandPaletteItems({ open: true, query: '', ...handlers() }),
    );
    await waitFor(() => expect(cmd('can_fork_session')).toHaveLength(1));
    expect(ids(result.current)).not.toContain('command:fork-session');
  });

  /** A supporting terminal is a negative tab id and has no conversation. */
  it('does not probe a supporting terminal for forkability', () => {
    useUiStore.setState({ activeTabId: -5 });
    renderHook(() => useCommandPaletteItems({ open: true, query: '', ...handlers() }));
    expect(cmd('can_fork_session')).toHaveLength(0);
  });

  it('does not probe when no tab is focused', () => {
    useUiStore.setState({ activeTabId: null });
    renderHook(() => useCommandPaletteItems({ open: true, query: '', ...handlers() }));
    expect(cmd('can_fork_session')).toHaveLength(0);
  });

  /**
   * The probe is a round trip, so its answer can arrive after the palette has
   * closed. Without the cancellation flag that late answer would set state on a
   * closed palette — and the item would be waiting, already offered, the next
   * time it opened for a different tab.
   */
  it('drops a fork answer that arrives after the palette closed', async () => {
    h.canFork = 'hang';
    const { result, rerender } = renderHook(
      ({ open }) => useCommandPaletteItems({ open, query: '', ...handlers() }),
      { initialProps: { open: true } },
    );
    await waitFor(() => expect(cmd('can_fork_session')).toHaveLength(1));

    rerender({ open: false });
    await act(async () => {
      h.releaseFork?.(true);
      await Promise.resolve();
    });

    expect(ids(result.current)).not.toContain('command:fork-session');
  });

  /**
   * The hook's other job is binding the caller's handlers to the items. A
   * mis-bound callback is an item that looks right and does someone else's job.
   */
  it('binds the caller handlers to the items that carry them', async () => {
    const cb = handlers();
    const { result } = renderHook(() => useCommandPaletteItems({ open: true, query: '', ...cb }));
    await waitFor(() => expect(ids(result.current)).toContain('cmd:new-session'));

    const run = (id: string) => {
      const item = result.current.find((i) => i.id === id);
      expect(item, `no palette item ${id}`).toBeTruthy();
      return act(async () => {
        await item!.run();
      });
    };

    await run('cmd:new-session');
    expect(cb.onNewSession).toHaveBeenCalledTimes(1);

    await run('cmd:fan-out');
    expect(cb.onFanOut).toHaveBeenCalledTimes(1);

    await run('cmd:search-history');
    expect(cb.onSearchHistory).toHaveBeenCalledTimes(1);

    await run('cmd:search-failed-this-week');
    expect(cb.onSearchFailedThisWeek).toHaveBeenCalledTimes(1);

    await run('cmd:tutorial');
    expect(cb.onShowTutorial).toHaveBeenCalledTimes(1);

    await run('setting:open');
    expect(cb.onOpenSettings).toHaveBeenCalledTimes(1);

    // Each handler is bound to exactly one item, so running five did not run a
    // sixth by accident.
    expect(cb.onFork).not.toHaveBeenCalled();
    expect(cb.onSplitPane).not.toHaveBeenCalled();
  });

  it('binds the split handler to the split items', async () => {
    const cb = handlers();
    const { result } = renderHook(() => useCommandPaletteItems({ open: true, query: '', ...cb }));
    await waitFor(() => expect(ids(result.current)).toContain('cmd:split-right'));

    await act(async () => {
      await result.current.find((i) => i.id === 'cmd:split-right')!.run();
    });
    // 'row'/'column', not 'right'/'down': the labels are the user's words and
    // the argument is the layout axis.
    expect(cb.onSplitPane).toHaveBeenCalledWith('row');

    await act(async () => {
      await result.current.find((i) => i.id === 'cmd:split-down')!.run();
    });
    expect(cb.onSplitPane).toHaveBeenCalledWith('column');
  });
});
