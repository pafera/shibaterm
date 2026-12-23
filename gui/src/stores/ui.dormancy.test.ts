import { describe, it, expect, beforeEach } from 'vitest';
import { useUiStore } from './ui';

/**
 * The reaped-session bookkeeping in the UI store.
 *
 * `reapedSessions` is a strict subset of `pendingRestoreResume` — reaped
 * implies dormant, never the reverse — and the two are cleared together. What
 * is worth pinning is that relationship, because the panel a tab renders is
 * decided by both: dormant chooses the resumable panel over the dead-session
 * overlay, and reaped chooses what that panel says.
 */
describe('reaped sessions', () => {
  beforeEach(() => {
    useUiStore.setState({ pendingRestoreResume: [], reapedSessions: {} });
  });

  it('parks the tab dormant and records how long it had been idle', () => {
    useUiStore.getState().markSessionReaped(4, 120);

    const { pendingRestoreResume, reapedSessions } = useUiStore.getState();
    expect(pendingRestoreResume).toEqual([4]);
    expect(reapedSessions[4]).toBe(120);
  });

  // Both writes land in one producer, so a subscriber can never observe the
  // status-driven half without the other — the window in which `TerminalTab`
  // would render the dismissible dead-session overlay instead.
  it('never leaves a reaped session out of the dormant set', () => {
    useUiStore.getState().markSessionReaped(4, 30);
    useUiStore.getState().markSessionReaped(9, 60);

    const { pendingRestoreResume, reapedSessions } = useUiStore.getState();
    for (const id of Object.keys(reapedSessions)) {
      expect(pendingRestoreResume).toContain(Number(id));
    }
  });

  it('is idempotent, so a re-emitted event does not duplicate the tab', () => {
    useUiStore.getState().markSessionReaped(4, 120);
    useUiStore.getState().markSessionReaped(4, 121);

    expect(useUiStore.getState().pendingRestoreResume).toEqual([4]);
    expect(useUiStore.getState().reapedSessions[4]).toBe(121);
  });

  // Resuming clears both. A leftover `reapedSessions` entry would put "Paused
  // after N min idle" back on the next time the session went dormant for an
  // entirely different reason.
  it('clears with the dormant membership it rides on', () => {
    useUiStore.getState().markSessionReaped(4, 120);

    useUiStore.getState().clearPendingRestoreResume(4);

    expect(useUiStore.getState().pendingRestoreResume).toEqual([]);
    expect(useUiStore.getState().reapedSessions[4]).toBeUndefined();
  });

  it('leaves the arrays alone for a session that was never dormant', () => {
    const before = useUiStore.getState().pendingRestoreResume;

    useUiStore.getState().clearPendingRestoreResume(99);

    expect(useUiStore.getState().pendingRestoreResume).toBe(before);
  });
});
