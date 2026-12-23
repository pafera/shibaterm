import { useDomainStore } from '../stores/domain';
import { wantsBracketedPaste } from './terminalModes';
import type { MultilinePastePolicy } from '../types';

/** What the user chose for a multi-line paste. */
export type MultilinePasteDecision = 'paste' | 'one-line' | 'cancel';

/**
 * Per-tab askers, registered by the `TerminalTab` that owns the pane.
 *
 * Per tab rather than one global slot: a split shows several panes and the
 * modal belongs to the one the paste is going into. A tab with no asker
 * pastes unchanged — a missing modal host must not swallow a paste.
 */
const askers = new Map<number, (text: string) => Promise<MultilinePasteDecision>>();

/** Register (and return the unregister for) one pane's confirm handler. */
export function registerMultilinePasteAsk(
  tabId: number,
  ask: (text: string) => Promise<MultilinePasteDecision>,
): () => void {
  askers.set(tabId, ask);
  return () => {
    if (askers.get(tabId) === ask) askers.delete(tabId);
  };
}

/**
 * What a multi-line paste should become, asking the pane when the policy says
 * to. `null` means the user cancelled.
 *
 * Only *interior* newlines matter. `normalizePaste` has already dropped the
 * trailing one, so the ordinary "copy a command, paste it" case — one line
 * plus a newline — never asks: the newline it would have run is already gone.
 *
 * A pane with bracketed paste on is left alone under `unbracketed`, because
 * the markers tell the program the extent of the paste and no interior newline
 * executes until the user submits it.
 */
export async function resolveMultilinePaste(
  tabIds: readonly number[],
  text: string,
): Promise<string | null> {
  if (!text.includes('\n')) return text;

  const policy: MultilinePastePolicy =
    useDomainStore.getState().terminalPermissions.confirm_multiline_paste;
  if (policy === 'never') return text;
  if (policy === 'unbracketed' && tabIds.every((id) => wantsBracketedPaste(id))) return text;

  const ask = askers.get(tabIds[0] ?? -1);
  if (!ask) return text;

  const decision = await ask(text);
  if (decision === 'cancel') return null;
  // Joined with single spaces: the snippet stays one command, which is the
  // safe reading of a paste the user did not want run line by line.
  return decision === 'one-line' ? text.replace(/\n+/g, ' ') : text;
}
