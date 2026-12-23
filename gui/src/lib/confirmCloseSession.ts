import { useUiStore } from '../stores/ui';
import type { SessionStatus } from '../types';

/**
 * Resolver for the confirmation currently on screen, if any. Module-level,
 * not in the store — a promise resolver isn't state: not serializable,
 * nothing renders from it, and a function in an immer-backed store breaks
 * the store's snapshot property.
 */
let pending: ((confirmed: boolean) => void) | null = null;

/**
 * Which session statuses make a close destructive enough to confirm.
 *
 * `active` and `waiting` both mean a tool process is alive — `waiting` is an
 * AI CLI sitting at a prompt mid-turn, exactly where a stray ⌘W throws away
 * work. An `ended` session has nothing left to kill, so it keeps closing
 * instantly: the friction tracks blast radius, not session state.
 */
export function closeNeedsConfirmation(status: SessionStatus | undefined): boolean {
  return status === 'active' || status === 'waiting';
}

/**
 * Ask the user to confirm tearing down one or more live sessions; resolves to
 * their answer. One dialog per *request*, not per session — bulk close is one
 * decision, and N dialogs would train the reflex that dismisses them.
 *
 * A confirm rather than `delete_project`'s 10s undo — closing kills child
 * processes, which a trash entry can't restore.
 *
 * A second request while one is on screen answers `false` rather than
 * replacing it — a queued double ⌘W must not consent to the first dialog.
 */
export function confirmCloseSession(
  sessionIds: number[],
  label: string,
  noun: 'session' | 'terminal' = 'session',
): Promise<boolean> {
  if (pending) return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    pending = resolve;
    useUiStore.getState().showCloseConfirm({ sessionIds, label, noun });
  });
}

/** Answer the confirmation on screen. No-op when there is none. */
export function resolveCloseConfirm(confirmed: boolean): void {
  const resolve = pending;
  pending = null;
  useUiStore.getState().hideCloseConfirm();
  resolve?.(confirmed);
}
