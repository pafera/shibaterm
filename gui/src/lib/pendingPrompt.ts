import { writeTextToPty } from './terminalIo';
import { normalizePaste, wrapBracketedPaste } from './bracketedPaste';

/**
 * Text queued to be typed into a session once its tool is ready. Not a
 * `write_pty` right after spawn — `resume_session` returns before the
 * child's TUI puts the tty into raw mode (`tcsetattr(TCSAFLUSH)`), which
 * silently discards anything already written. First output is the signal
 * the flush is past. Fire-once per tab; dropped if none ever arrives.
 */

const pending = new Map<number, string>();

/** Queue `text` to be typed into `tabId` once its process paints anything. */
export function queuePrompt(tabId: number, text: string): void {
  if (text === '') return;
  pending.set(tabId, text);
}

/**
 * Deliver `tabId`'s queued prompt, if any. Called from the single
 * `pty_output` handler, so it sees the first byte whether or not the pane
 * has mounted. Returns whether anything was sent.
 */
export function deliverPromptOnFirstOutput(tabId: number): boolean {
  const text = pending.get(tabId);
  if (text === undefined) return false;
  pending.delete(tabId);
  // A multi-line prompt goes as one bracketed paste so its newlines stay
  // literal — a batching TUI reads a raw newline as Enter and submits the
  // first line alone. No trailing newline is added: the caller decides
  // whether this is "type this" or "type this and run it", and adding one
  // here would make "type this and let me edit it" unspellable.
  writeTextToPty(
    tabId,
    text.includes('\n') ? wrapBracketedPaste(tabId, normalizePaste(text)) : text,
  );
  return true;
}

/**
 * Arm a fan-out's prompt for a session just created. Separate entry point
 * from `queuePrompt` so trimming (textarea leading/trailing whitespace)
 * lives with the queue, not scattered at call sites.
 */
export function armFanOutPrompt(sessionId: number, prompt: string): void {
  queuePrompt(sessionId, prompt.trim());
}

/** Forget a queued prompt — the tab was closed or its spawn failed. */
export function cancelPrompt(tabId: number): void {
  pending.delete(tabId);
}

/** Test-only: drop every queued prompt between cases. */
export function _resetForTest(): void {
  pending.clear();
}
