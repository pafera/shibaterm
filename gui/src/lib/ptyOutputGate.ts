/**
 * The gate between binding the PTY output stream and spawning the first
 * process into it. `listen('pty_output')` is async and `useStartupRestore`'s
 * effect runs first (declaration order), so a resumed session's opening
 * bytes could be emitted before this window has anywhere to put them — the
 * replay handoff recovers the screen but not scrollback.
 *
 * A module-level promise, not a value `useTauriEvents` returns: the waiting
 * hook must be able to hold it before the resolving hook has rendered.
 */

let markBound: () => void;
const bound = new Promise<void>((resolve) => {
  markBound = resolve;
});

/**
 * Say that `pty_output` is bound — or that binding it failed, which answers
 * the same question the gate asks. A failed registration is never retried,
 * and holding the restore for it would trade lost scrollback for no session.
 */
export function markPtyOutputBound(): void {
  markBound();
}

/** Resolves once `pty_output` is bound. Never rejects. */
export function whenPtyOutputBound(): Promise<void> {
  return bound;
}
