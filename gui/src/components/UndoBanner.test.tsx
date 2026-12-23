import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor, fireEvent } from '@testing-library/react';

/**
 * The surface that reverses a destructive delete.
 *
 * It sat at 31% line coverage, which meant the two rules that make the undo
 * window safe were asserted by nothing: the expiry dismissal is *token-matched*
 * so it cannot take away a newer delete's banner, and a `false` from the backend
 * (the window closed between render and click) is reported as an expiry rather
 * than as a failure. Both are races, so neither is going to be found by using
 * the app.
 */

const h = vi.hoisted(() => ({
  /** What `undo_delete` answers, or `'throw'`. */
  restored: true as boolean | 'throw',
  calls: [] as unknown[],
  errors: [] as { title: string; body: unknown }[],
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string, args: unknown) => {
    h.calls.push({ cmd, args });
    if (cmd !== 'undo_delete') return undefined;
    if (h.restored === 'throw') throw new Error('database is locked');
    return h.restored;
  }),
}));

vi.mock('../lib/notifications', () => ({
  notifyError: (title: string, body: unknown) => h.errors.push({ title, body }),
}));

import UndoBanner from './UndoBanner';
import { useUiStore } from '../stores/ui';

const UNDO_WINDOW_MS = 10_000;

/** Stage a delete the way `delete_project`'s caller does. */
function stageUndo(token = 1, label = 'project "demo"', msLeft = UNDO_WINDOW_MS) {
  act(() => {
    useUiStore.getState().showUndo({ token, label, expiresAt: Date.now() + msLeft });
  });
}

describe('UndoBanner', () => {
  beforeEach(() => {
    h.restored = true;
    h.calls = [];
    h.errors = [];
    act(() => useUiStore.setState({ pendingUndo: null }));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders nothing when no delete is pending', () => {
    const { container } = render(<UndoBanner onUndone={vi.fn()} />);
    expect(container.firstChild).toBeNull();
  });

  /// Fake timers, so the component's mount-time `Date.now()` and the
  /// `expiresAt` staged here are the same reading. With the real clock any
  /// gap between the two — routine under full-suite load — makes `Math.ceil`
  /// render 11s where the window is 10s, which is the test being wrong about
  /// its own setup rather than the countdown being wrong.
  it('names what was deleted and how long is left', () => {
    vi.useFakeTimers();
    stageUndo(1, 'project "demo"');
    render(<UndoBanner onUndone={vi.fn()} />);
    expect(screen.getByRole('status').textContent).toContain('project "demo" deleted');
    expect(screen.getByText('10s')).toBeTruthy();
  });

  // The countdown ticks every second inside role="status"; left exposed it
  // re-announces the whole banner each second for the whole window.
  it('hides the per-second countdown from the live region', () => {
    vi.useFakeTimers();
    stageUndo(1, 'project "demo"');
    render(<UndoBanner onUndone={vi.fn()} />);
    expect(screen.getByText('10s').getAttribute('aria-hidden')).toBe('true');
    // Still announced: what was deleted.
    expect(screen.getByRole('status').textContent).toContain('project "demo" deleted');
  });

  it('restores the delete and tells the caller', async () => {
    const onUndone = vi.fn();
    render(<UndoBanner onUndone={onUndone} />);
    stageUndo(7);

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));

    await waitFor(() => expect(onUndone).toHaveBeenCalledTimes(1));
    expect(h.calls).toEqual([{ cmd: 'undo_delete', args: { token: 7 } }]);
    // The banner goes either way: the delete is no longer pending.
    await waitFor(() => expect(useUiStore.getState().pendingUndo).toBeNull());
  });

  /**
   * The window can close between the render and the click. That is a race, not
   * a failure — reporting it as one would tell the user something broke when
   * the app did exactly what it said it would.
   */
  it('reports a lost race as an expiry rather than as a failure', async () => {
    const onUndone = vi.fn();
    h.restored = false;
    render(<UndoBanner onUndone={onUndone} />);
    stageUndo();

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));

    await waitFor(() => expect(h.errors).toHaveLength(1));
    expect(h.errors[0].title).toBe('Undo window expired');
    expect(onUndone).not.toHaveBeenCalled();
  });

  it('reports a backend failure as a failure', async () => {
    h.restored = 'throw';
    render(<UndoBanner onUndone={vi.fn()} />);
    stageUndo();

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));

    await waitFor(() => expect(h.errors).toHaveLength(1));
    expect(h.errors[0].title).toBe('Failed to undo delete');
    // And the banner still goes, so a failed undo does not leave a button that
    // will keep failing.
    await waitFor(() => expect(useUiStore.getState().pendingUndo).toBeNull());
  });

  it('dismisses without undoing', () => {
    const onUndone = vi.fn();
    render(<UndoBanner onUndone={onUndone} />);
    stageUndo(3);

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss undo' }));

    expect(useUiStore.getState().pendingUndo).toBeNull();
    expect(h.calls).toEqual([]);
    expect(onUndone).not.toHaveBeenCalled();
  });

  it('counts down as the window runs out', () => {
    vi.useFakeTimers();
    try {
      render(<UndoBanner onUndone={vi.fn()} />);
      stageUndo(1, 'project "demo"', 10_000);
      expect(screen.getByText('10s')).toBeTruthy();
      act(() => {
        vi.advanceTimersByTime(4_000);
      });
      expect(screen.getByText('6s')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('takes itself away when the window runs out', () => {
    vi.useFakeTimers();
    try {
      render(<UndoBanner onUndone={vi.fn()} />);
      stageUndo(1, 'project "demo"', 1_000);
      act(() => {
        vi.advanceTimersByTime(1_100);
      });
      expect(useUiStore.getState().pendingUndo).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  /**
   * The load-bearing half of the expiry timer. A second delete supersedes the
   * first; the first banner's timer is still scheduled and will fire. Without
   * the token match it would dismiss the *newer* banner, silently removing the
   * only route back from a delete the user made two seconds ago.
   */
  it('an expiring banner never dismisses the delete that replaced it', () => {
    vi.useFakeTimers();
    try {
      render(<UndoBanner onUndone={vi.fn()} />);
      stageUndo(1, 'first', 1_000);
      // The second delete lands well before the first window closes.
      stageUndo(2, 'second', 10_000);
      act(() => {
        vi.advanceTimersByTime(2_000);
      });
      expect(useUiStore.getState().pendingUndo).toMatchObject({ token: 2, label: 'second' });
    } finally {
      vi.useRealTimers();
    }
  });

  /** A second click while the first is in flight must not send a second undo. */
  it('ignores a second click while the undo is in flight', async () => {
    render(<UndoBanner onUndone={vi.fn()} />);
    stageUndo(4);

    const button = screen.getByRole('button', { name: 'Undo' });
    fireEvent.click(button);
    expect(screen.getByRole('button', { name: 'Undoing…' })).toBeDisabled();
    fireEvent.click(button);

    await waitFor(() => expect(useUiStore.getState().pendingUndo).toBeNull());
    expect(h.calls).toHaveLength(1);
  });
});
