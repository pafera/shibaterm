import { wantsBracketedPaste } from './terminalModes';

/**
 * Paste encoding shared by the clipboard path and the queue/fan-out delivery
 * paths. A leaf module — it imports only the per-tab mode registry, so the
 * pure `promptQueue` helpers can reach it without pulling in `terminalIo`
 * (which reaches back into the UI store).
 */

/** DECSET 2004 paste delimiters. */
export const PASTE_START = '\x1b[200~';
export const PASTE_END = '\x1b[201~';

/**
 * Normalize CRLF/CR to LF, strip trailing newlines so a trailing `\n` can't
 * auto-execute shell commands or submit AI tool input prematurely, and drop
 * every other C0 control byte (ESC included) so a copied ESC can't forge a
 * bracketed-paste END marker and smuggle a second, unreviewed command past
 * the paste boundary.
 */
export function normalizePaste(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[\x00-\x08\x0b-\x1f]/g, '')
    .replace(/\n+$/, '');
}

/**
 * Wrap `text` in DECSET 2004 markers when the program in `tabId` asked for
 * them. Unwrapped otherwise — markers sent to a program that never enabled
 * the mode would show up as literal `[200~`.
 */
export function wrapBracketedPaste(tabId: number, text: string): string {
  return wantsBracketedPaste(tabId) ? PASTE_START + text + PASTE_END : text;
}
