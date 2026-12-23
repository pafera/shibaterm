/**
 * Per-tab terminal mode state the input path needs but does not own.
 *
 * Only bracketed paste (DECSET 2004) so far. `pasteIntoPty` fans out to tab
 * ids it holds no `Terminal` for — broadcast, splits — so the mounted pane
 * publishes a reader here instead. Registered through `registerTerminal` so it
 * is withdrawn with the other handles; a stale entry pins a disposed xterm.
 */
export const terminalBracketedPasteRegistry = new Map<number, () => boolean>();

/**
 * Does the program running in `tabId` want pastes wrapped in DECSET 2004
 * markers? An unmounted tab has no reader, and unwrapped is the safe answer.
 */
export function wantsBracketedPaste(tabId: number): boolean {
  return terminalBracketedPasteRegistry.get(tabId)?.() ?? false;
}
