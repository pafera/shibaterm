import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));

import { useGlobalShortcuts, type GlobalShortcutHandlers } from './useGlobalShortcuts';
import { useUiStore } from '../stores/ui';
import { useDomainStore } from '../stores/domain';

/**
 * Dispatch a chord the way the browser would. `code` rather than `key` because
 * that is what `chordMatches` compares — a chord has to survive the user's
 * keyboard layout.
 */
function press(code: string, mods: Partial<KeyboardEvent> = {}) {
  const event = new KeyboardEvent('keydown', {
    code,
    metaKey: true,
    bubbles: true,
    cancelable: true,
    ...mods,
  });
  act(() => {
    window.dispatchEvent(event);
  });
  return event;
}

function setup(overrides: Partial<GlobalShortcutHandlers> = {}) {
  const handlers: GlobalShortcutHandlers = {
    onOpenPalette: vi.fn(),
    onNewSession: vi.fn(),
    onNewShellTab: vi.fn(),
    onSplitPane: vi.fn(),
    onToggleSidebar: vi.fn(),
    onSearchHistory: vi.fn(),
    ...overrides,
  };
  const view = renderHook((props: GlobalShortcutHandlers) => useGlobalShortcuts(props), {
    initialProps: handlers,
  });
  return { handlers, view };
}

describe('useGlobalShortcuts', () => {
  // `chordMatches` resolves `CmdOrCtrl` per platform: Cmd on macOS, Ctrl
  // elsewhere. jsdom's UA is neither, so pin it to Mac for the block — every
  // `press()` below sets metaKey:true.
  beforeEach(() => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15',
    );
    invokeMock.mockReset();
    invokeMock.mockResolvedValue(undefined);
    useDomainStore.setState({ shortcuts: {}, activeTabs: [], supportingTerminals: [] });
    useUiStore.setState({
      activeTabId: null,
      recentActionIds: [],
      overviewActive: false,
      missionControlActive: false,
      broadcastInput: false,
      terminalSearchTabId: null,
      splitPanes: [],
    });
  });

  it.each([
    ['KeyK', {}, 'onOpenPalette' as const, undefined],
    ['KeyT', {}, 'onNewShellTab' as const, undefined],
    ['KeyD', {}, 'onSplitPane' as const, 'row'],
    ['KeyD', { shiftKey: true }, 'onSplitPane' as const, 'column'],
  ])('routes %s to its handler', (code, mods, handler, arg) => {
    const { handlers } = setup();

    press(code, mods);

    expect(handlers[handler]).toHaveBeenCalledTimes(1);
    if (arg) expect(handlers[handler]).toHaveBeenCalledWith(arg);
  });

  it.each([
    ['KeyF', {}, () => useUiStore.getState().terminalSearchTabId !== null],
    ['ArrowUp', {}, () => useUiStore.getState().overviewActive],
    ['KeyM', { shiftKey: true }, () => useUiStore.getState().missionControlActive],
    ['KeyB', { shiftKey: true }, () => useUiStore.getState().broadcastInput],
  ])('drives the store action bound to %s', (code, mods, read) => {
    useUiStore.setState({ activeTabId: 1 });
    setup();

    press(code, mods);
    expect(read()).toBe(true);
  });

  it('toggles the overview back off on a second press', () => {
    setup();

    press('ArrowUp');
    press('ArrowUp');
    // The overlay owns Escape-to-close; the chord has to be able to undo itself
    // or the only way out is a key this listener never sees.
    expect(useUiStore.getState().overviewActive).toBe(false);
  });

  it('claims the keystroke it handled', () => {
    setup();
    expect(press('KeyK').defaultPrevented).toBe(true);
  });

  it('leaves an unbound chord for the page', () => {
    const { handlers } = setup();

    const event = press('KeyZ');

    expect(event.defaultPrevented).toBe(false);
    expect(handlers.onOpenPalette).not.toHaveBeenCalled();
  });

  it('ignores a bare key that matches a chord without its modifier', () => {
    // Every rebindable chord is required to carry Cmd/Ctrl precisely so a bare
    // key cannot fire mid-word — there is no typing-target guard here.
    const { handlers } = setup();

    press('KeyK', { metaKey: false });
    expect(handlers.onOpenPalette).not.toHaveBeenCalled();
  });

  it('ignores auto-repeat, because every action here is a one-shot', () => {
    const { handlers } = setup();

    press('KeyK', { repeat: true });
    expect(handlers.onOpenPalette).not.toHaveBeenCalled();
  });

  it('honours a user override in place of the default chord', () => {
    useDomainStore.setState({ shortcuts: { open_palette: 'CmdOrCtrl+KeyP' } });
    const { handlers } = setup();

    press('KeyP');
    expect(handlers.onOpenPalette).toHaveBeenCalledTimes(1);

    press('KeyK');
    // The override replaces the default rather than adding to it, or a rebind
    // would leave the old chord live and able to collide with a new binding.
    expect(handlers.onOpenPalette).toHaveBeenCalledTimes(1);
  });

  it('reads the newest callbacks without re-binding the listener', () => {
    const { view } = setup();
    const replacement = vi.fn();

    view.rerender({
      onOpenPalette: replacement,
      onNewSession: vi.fn(),
      onNewShellTab: vi.fn(),
      onSplitPane: vi.fn(),
      onToggleSidebar: vi.fn(),
      onSearchHistory: vi.fn(),
    });
    press('KeyK');

    // Re-binding a window listener on every render is how a keystroke ends up
    // handled twice; the ref is what lets the binding outlive the closures.
    expect(replacement).toHaveBeenCalledTimes(1);
  });

  describe('close tab', () => {
    it('closes the focused tab through the teardown-owning hook', async () => {
      useUiStore.setState({ activeTabId: 1 });
      useDomainStore.setState({ activeTabs: [1], sessions: [] });
      setup();

      press('KeyW');

      // Routed through `useCloseTab` rather than the raw store action, so the
      // last tab of a session also ends the session.
      await vi.waitFor(() => expect(invokeMock).toHaveBeenCalled());
    });

    it('does nothing when no tab has focus', () => {
      setup();

      press('KeyW');
      expect(invokeMock).not.toHaveBeenCalled();
    });
  });

  describe('tab navigation', () => {
    beforeEach(() => {
      useDomainStore.setState({ activeTabs: [11, 22, 33] });
      useUiStore.setState({ activeTabId: 22, splitPanes: [] });
    });

    it('jumps to a tab by position with Cmd+digit', () => {
      setup();
      press('Digit3');
      expect(useUiStore.getState().activeTabId).toBe(33);
    });

    it('ignores a digit past the end of the strip', () => {
      setup();
      press('Digit9');
      expect(useUiStore.getState().activeTabId).toBe(22);
    });

    it('wraps forward and backward', () => {
      setup();
      press('BracketRight', { shiftKey: true });
      expect(useUiStore.getState().activeTabId).toBe(33);
      press('BracketRight', { shiftKey: true });
      expect(useUiStore.getState().activeTabId).toBe(11);
      press('BracketLeft', { shiftKey: true });
      expect(useUiStore.getState().activeTabId).toBe(33);
    });

    it('follows the digit-jumped tab into its project, like stepTab does', () => {
      // activeTabs indexes across every project; a digit landing outside the
      // selected project must move the sidebar selection along too, or the
      // strip (filtered by project) shows the jump into an empty-looking view.
      const session = (id: number, project_id: number) => ({
        id,
        project_id,
        tool: 'shell' as const,
        pane_id: null,
        pid: null,
        cwd: '/',
        bg_color: null,
        started_at: '2026-09-05T00:00:00Z',
        ended_at: null,
        status: 'active' as const,
        external_id: null,
        title: `s${id}`,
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
      });
      useDomainStore.setState({
        activeTabs: [11, 22, 33],
        sessions: [session(11, 10), session(22, 10), session(33, 20)],
      });
      useUiStore.setState({ selection: { kind: 'project', id: 10 } });
      setup();

      press('Digit3');

      expect(useUiStore.getState().activeTabId).toBe(33);
      expect(useUiStore.getState().selection).toEqual({ kind: 'project', id: 20 });
    });

    it('enters the strip from no selection', () => {
      useUiStore.setState({ activeTabId: null });
      setup();
      press('BracketRight', { shiftKey: true });
      expect(useUiStore.getState().activeTabId).toBe(11);
    });

    it('yields the digit to an action the user deliberately rebound onto it', () => {
      // The digits are the fixed default, not the priority: rebinding something
      // onto Cmd+4 has to win, or the rebind silently does nothing.
      useDomainStore.setState({ shortcuts: { open_palette: 'CmdOrCtrl+Digit1' } });
      const { handlers } = setup();
      press('Digit1');
      expect(handlers.onOpenPalette).toHaveBeenCalledTimes(1);
      expect(useUiStore.getState().activeTabId).toBe(22);
      useDomainStore.setState({ shortcuts: {} });
    });
  });

  describe('overlays', () => {
    it('opens the digest on the charts and switches rather than closing', () => {
      setup();
      press('KeyT', { shiftKey: true });
      expect(useUiStore.getState().digestActive).toBe(true);
      expect(useUiStore.getState().digestView).toBe('trends');

      // Summary chord while trends is showing switches the view.
      press('KeyG', { shiftKey: true });
      expect(useUiStore.getState().digestActive).toBe(true);
      expect(useUiStore.getState().digestView).toBe('summary');

      // Same chord again closes it.
      press('KeyG', { shiftKey: true });
      expect(useUiStore.getState().digestActive).toBe(false);
    });

    it('toggles the sidebar through the caller', () => {
      const { handlers } = setup();
      press('KeyB');
      expect(handlers.onToggleSidebar).toHaveBeenCalledTimes(1);
    });

    it('opens the New Session picker', () => {
      const { handlers } = setup();
      press('KeyN');
      expect(handlers.onNewSession).toHaveBeenCalledTimes(1);
    });
  });

  it('moves focus backwards through the split, not only forwards', () => {
    // `focusAdjacentPane(-1)` and `adjacentPaneTab` always supported this; the
    // gap was that no chord dispatched it, so keyboard users could only cycle.
    useDomainStore.setState({ activeTabs: [1, 2] });
    useUiStore.setState({
      activeTabId: 2,
      splitPanes: [
        { tabId: 1, flex: 1 },
        { tabId: 2, flex: 1 },
      ],
    });
    setup();

    press('BracketLeft');
    expect(useUiStore.getState().activeTabId).toBe(1);
  });

  it('records a dispatched chord for the Actions menu', () => {
    setup();

    press('KeyK');
    press('KeyN');

    // Newest first — the Actions menu renders this order verbatim.
    expect(useUiStore.getState().recentActionIds).toEqual(['new_session', 'open_palette']);
  });

  it('returns a dispatcher that runs an action without its chord', () => {
    const { handlers, view } = setup();

    act(() => view.result.current('open_palette'));

    expect(handlers.onOpenPalette).toHaveBeenCalledTimes(1);
    expect(useUiStore.getState().recentActionIds).toEqual(['open_palette']);
  });

  it('stops listening once the caller unmounts', () => {
    const { handlers, view } = setup();

    view.unmount();
    press('KeyK');

    expect(handlers.onOpenPalette).not.toHaveBeenCalled();
  });
});
