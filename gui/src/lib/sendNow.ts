import type { Session } from '../types';
import { deliverTextToPty } from './terminalIo';
import { wantsBracketedPaste } from './terminalModes';
import { submittable } from './promptQueue';

/**
 * A prompt sent to a session that is *already* waiting, rather than queued
 * behind the next turn.
 *
 * `usePromptQueue` delivers only on an active→waiting transition (see
 * `promptQueue.shouldDeliver`), so a prompt queued to a session that is already
 * waiting sits until some later turn ends — which may be a long time, or never.
 * "Send now" closes that gap without weakening the transition rule: it writes
 * the prompt immediately, through the same bracketed-paste path a normal
 * delivery uses, so a multi-line prompt is still one paste plus a single Enter.
 */

/**
 * Can `session` take a prompt right now?
 *
 * Only `waiting` with no approval dialog open: a prompt typed into a running
 * agent is noise, and the first keystrokes of one typed into an approval dialog
 * answer it. Same two conditions `shouldDeliver` gates on, minus the
 * transition — the point of "send now" is a session `shouldDeliver` skips.
 */
export function canSendNow(session: Session | undefined): boolean {
  return session?.status === 'waiting' && !session.pending_approval;
}

/**
 * Deliver `text` to `sessionId` immediately, submitted.
 *
 * `deliver` is injectable (defaults to the real PTY write) so a test can assert
 * the exact bytes without a process. Resolves `false` for an empty prompt or a
 * rejected write — the same "the bytes reached nobody" answer
 * `deliverTextToPty` gives, so a caller can tell the user rather than assume.
 */
export function sendPromptNow(
  sessionId: number,
  text: string,
  deliver: (sessionId: number, text: string) => Promise<boolean> = deliverTextToPty,
): Promise<boolean> {
  const prompt = text.trim();
  if (prompt === '') return Promise.resolve(false);
  return deliver(sessionId, submittable(prompt, wantsBracketedPaste(sessionId)));
}
