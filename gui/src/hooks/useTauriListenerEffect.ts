import { useEffect } from 'react';
import { listen } from '@tauri-apps/api/event';
import { notifyError } from '../lib/notifications';

/** Binds one Tauri event to a handler; see `useTauriListenerEffect`. */
export type RegisterListener = <T>(
  event: string,
  handler: (event: { payload: T }) => void,
  onSettled?: () => void,
) => void;

/**
 * The mount-once effect scaffold every backend-event family hook shares:
 * `listen()` each event independently (a slow or failed registration can't
 * block another), and unregister everything on unmount. Split out of the
 * former single `useTauriEvents` body so each event family — PTY delivery,
 * session state, prompt queue, notifications, monitor heartbeat — is its own
 * hook without re-deriving this bookkeeping per family.
 *
 * `setup(register)` runs once per mount and may return extra cleanup (a
 * timer, a store subscription) the family hook owns beyond its listeners.
 */
export function useTauriListenerEffect(
  setup: (register: RegisterListener) => (() => void) | void,
): void {
  useEffect(() => {
    let cancelled = false;
    const unlisteners: Array<() => void> = [];

    const register: RegisterListener = (event, handler, onSettled) => {
      listen(event, handler)
        .then((unlisten) => {
          onSettled?.();
          if (cancelled) {
            // Component unmounted before this promise resolved — clean up immediately.
            unlisten();
          } else {
            unlisteners.push(unlisten);
          }
        })
        .catch((err) => {
          onSettled?.();
          // A failed registration is a stream this window never receives
          // again, and every one is load-bearing (no `pty_output` means
          // terminals stop printing). No in-app remedy, so tell the user to reload.
          notifyError(`Lost backend updates: ${event}`, err);
        });
    };

    const extraCleanup = setup(register);

    return () => {
      cancelled = true;
      unlisteners.forEach((fn) => fn());
      extraCleanup?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once.
  }, []);
}
