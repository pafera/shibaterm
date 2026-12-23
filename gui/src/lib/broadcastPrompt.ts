/**
 * One prompt, queued into N sessions at once.
 *
 * The prompt queue (`lib/promptQueue.ts`) is per-session by design — each
 * queue answers "what should this session do next", and mixing sessions into
 * one queue would lose which prompt belonged to which turn. Broadcast does
 * not add a second queue: it calls the same `enqueuePrompt` once per
 * selected session, so delivery still goes through `usePromptQueue`'s
 * active→waiting gate, one session at a time, exactly as if each had been
 * queued by hand.
 */

import type { Session, ToolCapabilities } from '../types';
import { queueUnavailableReason } from './promptQueue';

/**
 * Sessions a broadcast can actually reach: waiting for input right now, and
 * able to hold a queue at all (see `queueUnavailableReason` — a shell or a
 * tool whose status is guessed rather than read is excluded there too).
 */
export function broadcastTargets(
  sessions: Session[],
  capabilitiesById: Map<string, ToolCapabilities>,
): Session[] {
  return sessions.filter(
    (session) =>
      session.status === 'waiting' &&
      queueUnavailableReason(session, capabilitiesById.get(session.tool)) === null,
  );
}

export interface BroadcastResult {
  delivered: number[];
  failed: { sessionId: number; error: string }[];
}

/**
 * Queue `text` into every session in `sessionIds`, via the injected
 * `enqueue` (the UI store's own `enqueuePrompt`, in production) — kept
 * pure/injectable so a test can assert the fan-out without a store.
 */
export function broadcastPrompt(
  text: string,
  sessionIds: number[],
  enqueue: (sessionId: number, text: string) => string | null,
): BroadcastResult {
  const delivered: number[] = [];
  const failed: { sessionId: number; error: string }[] = [];
  for (const sessionId of sessionIds) {
    const error = enqueue(sessionId, text);
    if (error === null) delivered.push(sessionId);
    else failed.push({ sessionId, error });
  }
  return { delivered, failed };
}
