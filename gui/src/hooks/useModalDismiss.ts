import { useEffect } from 'react';
import { useLatestRef } from './useLatestRef';

/**
 * The dismissible dialogs currently open, innermost last.
 *
 * Module-level stack rather than event-propagation: two `window` `keydown`
 * listeners both fire regardless of `stopPropagation`, and
 * `stopImmediatePropagation` stops later-registered ones — the outer dialog
 * silencing the inner, backwards from what's needed.
 *
 * Pushed/popped by the hook's own effect, so it's exactly the set of
 * mounted dialogs that asked to be dismissible; mount order (child after
 * parent) makes the last entry the innermost.
 */
const openDialogs: symbol[] = [];

/**
 * Escape closes this dialog. The one implementation of dismissal;
 * `modalContract.test.ts` requires every `aria-modal` component to have one.
 *
 * **Only the innermost open dialog acts** — dialogs stack (import
 * confirmation over settings drawer, etc.) and one Escape must close one.
 * See the stack above for why this isn't `stopPropagation`.
 *
 * `enabled` covers always-mounted dialogs that render `null` while closed,
 * and ones that must not be dismissed mid-operation. A disabled dialog isn't
 * on the stack, so a confirmation opened over it still answers Escape.
 */
export function useModalDismiss(onClose: () => void, enabled: boolean = true): void {
  const onCloseRef = useLatestRef(onClose);
  useEffect(() => {
    if (!enabled) return;
    const token = Symbol('dialog');
    openDialogs.push(token);
    const handler = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (openDialogs[openDialogs.length - 1] !== token) return;
      // Claimed, so a component that also binds Escape on an input inside this
      // dialog does not see it as unhandled.
      e.preventDefault();
      e.stopPropagation();
      onCloseRef.current();
    };
    window.addEventListener('keydown', handler);
    return () => {
      window.removeEventListener('keydown', handler);
      const at = openDialogs.lastIndexOf(token);
      if (at !== -1) openDialogs.splice(at, 1);
    };
  }, [enabled, onCloseRef]);
}

/** Test-only: the depth of the dismissible-dialog stack. */
export function _openDialogCountForTest(): number {
  return openDialogs.length;
}
