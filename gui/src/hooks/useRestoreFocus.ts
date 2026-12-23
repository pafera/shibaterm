import { useEffect, useRef } from 'react';

/**
 * Capture the element that had focus when the modal opened and restore focus
 * to it on close — required for keyboard/screen-reader users, who'd otherwise
 * lose their place when the modal's DOM node disappears.
 *
 * Captured during **render**, not an effect: React applies `autoFocus` at
 * commit, before any effect runs, so an effect-time capture in a modal with
 * an autofocused control would record that (about-to-unmount) control instead.
 *
 * `enabled` gates always-mounted dialogs that render `null` while closed —
 * same gate as {@link useFocusTrap}, so an always-mounted viewer doesn't
 * capture app-startup focus and never restore it.
 *
 * The captured node may itself be unmounted by restore time (its trigger row
 * was deleted while the modal was open), hence the guard before `.focus()`.
 *
 * One half of the `aria-modal` contract; {@link useFocusTrap} is the other,
 * enforced together by `modalContract.test.ts`. Call this hook first so
 * capture precedes any focus the trap moves.
 *
 * The restore itself runs in a microtask, not inline in the cleanup: both
 * hooks' cleanups are plain `useEffect` cleanups, flushed in one synchronous
 * pass regardless of which hook was called first, and `useFocusTrap`'s
 * cleanup is what removes `inert` from the rest of the app. `focus()` into a
 * still-inert subtree is a no-op (jsdom doesn't enforce `inert`, which is why
 * a test calling this inline would pass while Chromium fails), so deferring
 * one tick guarantees `inert` is already gone by the time this runs, no
 * matter the call order.
 */
export function useRestoreFocus(enabled: boolean = true): void {
  const previous = useRef<HTMLElement | null>(null);
  const capturedWhileEnabled = useRef(false);

  // Lazy one-shot init per open: set on the first render of an open dialog,
  // not again until it closes.
  if (enabled && !capturedWhileEnabled.current) {
    previous.current = document.activeElement as HTMLElement | null;
    capturedWhileEnabled.current = true;
  }

  useEffect(() => {
    if (!enabled) return;
    return () => {
      const trigger = previous.current;
      previous.current = null;
      capturedWhileEnabled.current = false;
      queueMicrotask(() => {
        if (trigger && document.body.contains(trigger) && typeof trigger.focus === 'function') {
          trigger.focus();
        }
      });
    };
  }, [enabled]);
}
