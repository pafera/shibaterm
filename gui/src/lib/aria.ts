import type { KeyboardEvent } from 'react';

/**
 * Keyboard-activation helper for `role="button"` divs/spans — unlike a real
 * `<button>`, they don't fire on Enter/Space by default, making the role a
 * lie. Pair with `tabIndex={0}` on the same element.
 */
export function activateOnKey<T extends Element>(handler: () => void) {
  return (e: KeyboardEvent<T>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      handler();
    }
  };
}

/**
 * DOM ids pairing a tab strip entry with its pane, for
 * `aria-controls`/`aria-labelledby` — without which `role="tab"`/`"tabpanel"`
 * isn't navigable by screen reader. Two functions, not a shared prefix
 * constant, so the pairing can't be spelled differently on each side.
 */
export function tabDomId(tabId: number): string {
  return `tab-${tabId}`;
}

export function tabPanelDomId(tabId: number): string {
  return `tabpanel-${tabId}`;
}
