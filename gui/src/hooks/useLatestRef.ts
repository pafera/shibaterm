import { useInsertionEffect, useRef, type MutableRefObject } from 'react';

/**
 * A ref that always holds the newest value of `value`.
 *
 * For long-lived imperative listeners — xterm's key handler, a ResizeObserver,
 * a selection callback — that are installed once and must not be torn down
 * every time a setting changes. Reading through the ref lets them see current
 * state without becoming an effect dependency.
 *
 * `TerminalTab` had six hand-written copies of this pattern, each a ref plus a
 * one-line effect.
 *
 * `useInsertionEffect`, not `useEffect`, and not an assignment in the render
 * body. A passive effect lands a commit late, which for `inputTargets` means
 * one keystroke going to the panes the previous render had. A render-body
 * assignment is current but writes during a render React may discard, and
 * publishes a value that has not committed. Insertion effects run in the
 * mutation phase — before every layout and passive effect of the same commit,
 * and only for renders that commit — so a reader running after any commit sees
 * that commit's value.
 */
export function useLatestRef<T>(value: T): MutableRefObject<T> {
  const ref = useRef(value);
  useInsertionEffect(() => {
    ref.current = value;
  }, [value]);
  return ref;
}
