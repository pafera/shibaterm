import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Arrow-key navigation over a list, with one tab stop for the whole thing —
 * without it, a per-row Tab stop with two focusable controls each makes a
 * forty-row sidebar eighty presses to get through.
 *
 * Deliberately **not** applied to the tab strip: dnd-kit's `KeyboardSensor`
 * needs every tab focusable so any can be picked up for reorder, and uses
 * the same arrow keys to move a picked-up tab. See `TabBar`'s sensor config.
 *
 * Caller spreads `itemProps(index)` onto each row's focusable element; the
 * hook owns which index is the tab stop, moves DOM focus on arrow press, and
 * re-homes when the list shrinks under the active index.
 *
 * No `role`/`aria-activedescendant` — real focus moves to a real element, so
 * Enter, Space, and row handlers keep working unchanged.
 */
export interface RovingTabIndex {
  /** Props for the focusable element of row `index`. */
  itemProps: (index: number) => {
    tabIndex: 0 | -1;
    ref: (node: HTMLElement | null) => void;
    onFocus: () => void;
    onKeyDown: (e: React.KeyboardEvent) => void;
  };
}

export function useRovingTabIndex(
  count: number,
  orientation: 'vertical' | 'grid' = 'vertical',
): RovingTabIndex {
  const [active, setActive] = useState(0);
  const nodes = useRef<(HTMLElement | null)[]>([]);
  // Set only by an arrow press, so the hook moves focus when the user asked it
  // to and never steals it on an unrelated re-render.
  const shouldFocus = useRef(false);

  // A shrunk list would otherwise leave the tab stop on a removed row, and
  // Tab would skip past the list entirely.
  useEffect(() => {
    if (count > 0 && active >= count) setActive(count - 1);
  }, [count, active]);

  useEffect(() => {
    if (!shouldFocus.current) return;
    shouldFocus.current = false;
    nodes.current[active]?.focus();
  }, [active]);

  const move = useCallback(
    (delta: number, absolute?: number) => {
      if (count === 0) return;
      shouldFocus.current = true;
      setActive((current) => {
        if (absolute !== undefined) return Math.max(0, Math.min(count - 1, absolute));
        // Clamped, not wrapped — wrapping from bottom to top reads as
        // "nothing happened"; the ends are where Tab takes over.
        return Math.max(0, Math.min(count - 1, current + delta));
      });
    },
    [count],
  );

  const itemProps = useCallback(
    (index: number) => ({
      tabIndex: (index === active ? 0 : -1) as 0 | -1,
      ref: (node: HTMLElement | null) => {
        nodes.current[index] = node;
      },
      // Click moves the tab stop with it, so Tab-out-and-back returns here.
      onFocus: () => setActive(index),
      onKeyDown: (e: React.KeyboardEvent) => {
        const forward = orientation === 'grid' ? ['ArrowDown', 'ArrowRight'] : ['ArrowDown'];
        const back = orientation === 'grid' ? ['ArrowUp', 'ArrowLeft'] : ['ArrowUp'];
        if (forward.includes(e.key)) {
          e.preventDefault();
          move(1);
        } else if (back.includes(e.key)) {
          e.preventDefault();
          move(-1);
        } else if (e.key === 'Home') {
          e.preventDefault();
          move(0, 0);
        } else if (e.key === 'End') {
          e.preventDefault();
          move(0, count - 1);
        }
      },
    }),
    [active, count, move, orientation],
  );

  return { itemProps };
}
