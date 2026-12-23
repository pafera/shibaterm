import { useEffect, type RefObject } from 'react';

/**
 * Selector for the elements a `Tab` press can land on. Deliberately syntactic:
 * a layout-based visibility test (`offsetParent`, `getClientRects`) reports
 * every element as hidden under jsdom, which would make the invariant this
 * hook exists to enforce untestable.
 */
const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]',
].join(',');

function tabbables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => el.tabIndex >= 0 && !el.hasAttribute('disabled') && el.closest('[inert]') === null,
  );
}

/**
 * Make the subtree outside `dialog` inert, and report what was changed so
 * the caller can undo exactly that much.
 *
 * Walks from the dialog to `<body>` marking every *sibling* along the path —
 * a single app root wouldn't work since modals render as its siblings.
 *
 * Skips two kinds of node: already-inert ones (a nested dialog closing must
 * not clear the outer dialog's marks), and scrims/backdrops (`aria-hidden` /
 * `role="presentation"`) — `inert` blocks pointer events too, so inerting a
 * scrim would delete click-outside-to-dismiss.
 */
function inertOutside(dialog: HTMLElement): HTMLElement[] {
  const marked: HTMLElement[] = [];
  let node: HTMLElement | null = dialog;
  while (node && node !== document.body && node.parentElement) {
    for (const sibling of Array.from(node.parentElement.children)) {
      if (sibling === node || !(sibling instanceof HTMLElement)) continue;
      if (sibling.hasAttribute('inert')) continue;
      if (sibling.getAttribute('aria-hidden') === 'true') continue;
      if (sibling.getAttribute('role') === 'presentation') continue;
      sibling.setAttribute('inert', '');
      marked.push(sibling);
    }
    node = node.parentElement;
  }
  return marked;
}

/**
 * Give a `role="dialog" aria-modal="true"` element the behaviour that
 * attribute promises: focus starts inside it, `Tab` cannot leave it, and
 * everything behind it is inert.
 *
 * Without this, in a terminal app the failure is functional, not just
 * accessibility: dialogs render as siblings *after* the terminal pane, and
 * xterm.js puts `tabindex="0"` on its helper textarea, so `Tab` past a
 * dialog's last control sends every keystroke into the running AI session.
 *
 * Pair with {@link useRestoreFocus} (returns focus to the trigger on close);
 * call it first so it captures the trigger before this hook moves focus.
 *
 * `active` is for dialogs that stay mounted while closed and render `null` —
 * the ref is empty on those renders, so an effect keyed only on the ref
 * would never re-run once the panel appears. Mount-only-while-open
 * components can omit it.
 *
 * Enforced by `modalContract.test.ts`: fails if a component writes
 * `aria-modal` without calling this hook.
 */
export function useFocusTrap(ref: RefObject<HTMLElement | null>, active = true): void {
  useEffect(() => {
    const dialog = active ? ref.current : null;
    if (!dialog) return;

    const marked = inertOutside(dialog);

    // React applies `autoFocus` before this passive effect runs, so this
    // only covers dialogs that didn't name their own initial focus.
    if (!dialog.contains(document.activeElement)) {
      const first = tabbables(dialog)[0];
      if (first) {
        first.focus();
      } else {
        if (!dialog.hasAttribute('tabindex')) dialog.setAttribute('tabindex', '-1');
        dialog.focus();
      }
    }

    // Bound on the dialog, not `window`: with a nested dialog open, only the
    // innermost trap sees the keystroke, so the two can't fight over it.
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const items = tabbables(dialog);
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const edge = e.shiftKey ? items[0] : items[items.length - 1];
      if (document.activeElement !== edge) return;
      e.preventDefault();
      (e.shiftKey ? items[items.length - 1] : items[0]).focus();
    };
    dialog.addEventListener('keydown', onKeyDown);

    return () => {
      dialog.removeEventListener('keydown', onKeyDown);
      for (const el of marked) el.removeAttribute('inert');
    };
  }, [ref, active]);
}
