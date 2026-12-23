import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { SupportingTerminal } from '../types';

/**
 * The split action's preference order, which is the whole hook.
 *
 * It was at 10% line coverage, so the rule the feature is built on — *never
 * spawn a process the user did not ask for while something suitable is already
 * open* — was asserted by nothing. Getting it wrong is not a cosmetic bug: the
 * failure is a shell process appearing on every Cmd+D, one per split, for the
 * life of the session.
 */

const h = vi.hoisted(() => ({
  spawned: [] as number[],
  spawnFails: false,
  errors: [] as { title: string; body: string }[],
}));

// One stable function, like the real `useSpawnShell`'s `useCallback`. A mock
// that returned a fresh closure per render would make the identity assertion
// below a test of the mock.
vi.mock('./useSpawnShell', () => {
  const spawn = async (sessionId: number) => {
    if (h.spawnFails) throw new Error('shell: no such file or directory');
    h.spawned.push(sessionId);
    return -900;
  };
  return { useSpawnShell: () => spawn };
});

vi.mock('../lib/notifications', () => ({
  notifyError: (title: string, body: string) => h.errors.push({ title, body }),
}));

import { useSplitPane } from './useSplitPane';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import { DIVIDER_PX, MAX_SPLIT_PANES, MIN_PANE_PX } from '../lib/splitPanes';

function terminal(id: number, sessionId: number): SupportingTerminal {
  return {
    id,
    session_id: sessionId,
    pty_key: `shell-${id}`,
    label: 'zsh',
    created_at: '2026-01-01T00:00:00Z',
  };
}

/** A supporting terminal occupies the negative of its own id as a tab. */
const tabOf = (terminalId: number) => -terminalId;

describe('useSplitPane', () => {
  beforeEach(() => {
    h.spawned = [];
    h.spawnFails = false;
    h.errors = [];
    useDomainStore.setState({ supportingTerminals: [] });
    useUiStore.setState({ activeTabId: null, splitPanes: [], pendingSplit: null });
  });

  /**
   * `area` is the terminal area's measured size. Left out, the ref reads as
   * unmeasured (what jsdom reports anyway) and the ceiling is the cap — so
   * every test that is not about window size is unaffected by it.
   */
  const split = (visibleTabs: number[], area?: { width: number; height: number }) => {
    const element =
      area === undefined ? null : ({ getBoundingClientRect: () => area } as unknown as HTMLElement);
    return renderHook(() => useSplitPane(visibleTabs, { current: element })).result.current;
  };

  it('does nothing when nothing is focused', async () => {
    const run = split([1, 2]);
    await act(async () => run('row'));
    expect(useUiStore.getState().splitPanes).toEqual([]);
    expect(h.spawned).toEqual([]);
  });

  /**
   * Preference 1: another tab of the *same session*. Splitting is nearly always
   * "this session's shell beside this session's tool", and that shell usually
   * already exists.
   */
  it('prefers an off-screen tab of the same session over anything else', async () => {
    useDomainStore.setState({ supportingTerminals: [terminal(5, 1)] });
    useUiStore.setState({ activeTabId: 1 });
    // Tab 2 belongs to another session and comes first in the visible list, so
    // picking it would mean the order of the list decided, not the rule.
    const run = split([1, 2, tabOf(5)]);
    await act(async () => run('row'));

    expect(useUiStore.getState().splitPanes.map((p) => p.tabId)).toEqual([1, tabOf(5)]);
    expect(h.spawned).toEqual([]);
  });

  /**
   * Preference 2: any other open tab. A split must not spawn while something
   * suitable is a click away.
   */
  it('falls back to any other visible tab rather than spawning', async () => {
    useUiStore.setState({ activeTabId: 1 });
    const run = split([1, 2]);
    await act(async () => run('row'));

    expect(useUiStore.getState().splitPanes.map((p) => p.tabId)).toEqual([1, 2]);
    expect(h.spawned).toEqual([]);
  });

  /** Preference 3, and the only case where there is genuinely nothing to show. */
  it('spawns a shell for the focused session only when nothing else is open', async () => {
    useUiStore.setState({ activeTabId: 1 });
    const run = split([1]);
    await act(async () => run('row'));

    expect(h.spawned).toEqual([1]);
    // The pending split is what tells the `tab-opened` handler to add a pane
    // rather than replace the focused one; the new tab has not arrived yet.
    expect(useUiStore.getState().pendingSplit).toMatchObject({
      anchorTabId: 1,
      direction: 'row',
    });
  });

  it('splits a supporting terminal against its own session', async () => {
    useDomainStore.setState({ supportingTerminals: [terminal(5, 1)] });
    useUiStore.setState({ activeTabId: tabOf(5) });
    const run = split([tabOf(5)]);
    await act(async () => run('column'));

    expect(h.spawned).toEqual([1]);
    expect(useUiStore.getState().pendingSplit).toMatchObject({ direction: 'column' });
  });

  /**
   * A tab whose session cannot be resolved has nothing to spawn *for*, so the
   * action stops rather than spawning against a guess.
   */
  it('does not spawn when the focused tab belongs to no known session', async () => {
    // A negative tab id with no matching supporting terminal in the store.
    useUiStore.setState({ activeTabId: tabOf(404) });
    const run = split([tabOf(404)]);
    await act(async () => run('row'));

    expect(h.spawned).toEqual([]);
    expect(useUiStore.getState().pendingSplit).toBeNull();
    expect(useUiStore.getState().splitPanes).toEqual([]);
  });

  it('refuses past the pane ceiling and says why', async () => {
    const tabs = Array.from({ length: MAX_SPLIT_PANES }, (_, i) => i + 1);
    useUiStore.setState({
      activeTabId: 1,
      splitPanes: tabs.map((tabId) => ({ tabId, flex: 1 })),
    });
    const run = split([...tabs, 99]);
    await act(async () => run('row'));

    expect(h.spawned).toEqual([]);
    expect(h.errors).toHaveLength(1);
    expect(h.errors[0].body).toContain(String(MAX_SPLIT_PANES));
    expect(useUiStore.getState().splitPanes).toHaveLength(MAX_SPLIT_PANES);
  });

  /**
   * The ceiling is what the window fits, not a constant: a narrow window
   * refuses a third pane the same window would allow if it were wider. Without
   * this the cap produced panes too narrow to read a line of output in.
   */
  it('refuses at what the window fits rather than at the cap', async () => {
    const narrow = { width: MIN_PANE_PX.row * 2 + DIVIDER_PX, height: 900 };
    useUiStore.setState({
      activeTabId: 1,
      splitPanes: [
        { tabId: 1, flex: 1 },
        { tabId: 2, flex: 1 },
      ],
    });
    const run = split([1, 2, 3], narrow);
    await act(async () => run('row'));

    expect(h.errors[0].body).toContain('2 panes side by side');
    expect(useUiStore.getState().splitPanes).toHaveLength(2);
  });

  /** The same window, split the other way, has room the row axis did not. */
  it('measures the axis being split', async () => {
    const area = { width: MIN_PANE_PX.row * 2 + DIVIDER_PX, height: MIN_PANE_PX.column * 4 };
    useUiStore.setState({
      activeTabId: 1,
      splitPanes: [
        { tabId: 1, flex: 1 },
        { tabId: 2, flex: 1 },
      ],
    });
    const run = split([1, 2, 3], area);
    await act(async () => run('column'));

    expect(h.errors).toEqual([]);
    expect(useUiStore.getState().splitPanes.map((p) => p.tabId)).toEqual([1, 3, 2]);
  });

  /**
   * A failed spawn must clear the pending split. Left set, the *next* tab to
   * open anywhere in the window would be captured into a split the user never
   * completed.
   */
  it('clears the pending split when the spawn fails, and reports it', async () => {
    h.spawnFails = true;
    useUiStore.setState({ activeTabId: 1 });
    const run = split([1]);
    await act(async () => run('row'));

    expect(useUiStore.getState().pendingSplit).toBeNull();
    expect(h.errors).toHaveLength(1);
    expect(h.errors[0].title).toBe('Failed to split pane');
  });

  /**
   * The callback is handed to a window-level keydown listener that registers
   * once, so it has to stay stable while the visible-tab list changes under it —
   * and it must still read the *current* list, not the one it closed over.
   */
  it('keeps one callback identity while reading the latest visible tabs', async () => {
    useUiStore.setState({ activeTabId: 1 });
    // One ref object across rerenders, as `useRef` gives the real caller.
    const areaRef = { current: null };
    const { result, rerender } = renderHook(({ tabs }) => useSplitPane(tabs, areaRef), {
      initialProps: { tabs: [1] },
    });
    const first = result.current;
    rerender({ tabs: [1, 2] });
    expect(result.current).toBe(first);

    await act(async () => first('row'));
    // Tab 2 arrived after the callback was created; a stale closure would have
    // spawned instead.
    expect(useUiStore.getState().splitPanes.map((p) => p.tabId)).toEqual([1, 2]);
    expect(h.spawned).toEqual([]);
  });
});
