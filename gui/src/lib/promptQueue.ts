import type { Session, ToolCapabilities } from '../types';
import { toolDisplayName } from './tool';
import { MAX_PROMPT_CHARS } from './runtimeConstants';
import { PASTE_END, PASTE_START, normalizePaste } from './bracketedPaste';

/**
 * A per-session line of prompts, delivered one at a time as each turn ends.
 *
 * Lets a multi-step job ("run tests, fix failures, open PR") be set up once
 * rather than costing a round trip to the keyboard per step.
 *
 * Delivery hinges on the tool's own state (read by `monitor::state_watcher`)
 * transitioning to Waiting — see {@link shouldDeliver} for the exclusions,
 * each load-bearing: the failure mode is a prompt typed into a running agent.
 *
 * Not persisted: the queue lives in the UI store for one app run. A queue
 * that survived a restart would deliver yesterday's plan into whatever the
 * session has become, with nobody there to notice.
 */

/** Per session, the prompts still waiting to be sent, oldest first. */
export type PromptQueues = Record<number, string[]>;

/**
 * Longest queue a single session will hold.
 *
 * A queue is a plan, and more than a handful of steps is one nobody is
 * tracking against what the agent actually did. Stated in the UI, not
 * silently dropped.
 */
export const MAX_QUEUED_PROMPTS = 10;

/** Longest single prompt; declared in `shared/runtime-constants.json`, since
 * an MCP client can queue one too and both paths must refuse the same thing. */
export { MAX_PROMPT_CHARS } from './runtimeConstants';

/**
 * Add `text` to `sessionId`'s queue, or explain why not.
 *
 * Trimmed here for the same reason `armFanOutPrompt` trims: a textarea picks
 * up stray whitespace, and sending that into a TUI is noise at best.
 */
export function enqueuePrompt(
  queues: PromptQueues,
  sessionId: number,
  text: string,
): { queues: PromptQueues; error: string | null } {
  const prompt = text.trim();
  if (prompt === '') return { queues, error: null };
  if (prompt.length > MAX_PROMPT_CHARS) {
    return {
      queues,
      error: `That prompt is ${prompt.length} characters; the limit is ${MAX_PROMPT_CHARS}.`,
    };
  }
  const existing = queues[sessionId] ?? [];
  if (existing.length >= MAX_QUEUED_PROMPTS) {
    return {
      queues,
      error: `This session already has ${MAX_QUEUED_PROMPTS} prompts queued.`,
    };
  }
  return { queues: { ...queues, [sessionId]: [...existing, prompt] }, error: null };
}

/**
 * Take the next prompt off `sessionId`'s queue.
 *
 * Removes the entry before returning, so a caller can't deliver it and then
 * fail to remove it, which would resend it forever.
 */
export function dequeuePrompt(
  queues: PromptQueues,
  sessionId: number,
): { queues: PromptQueues; next: string | null } {
  const existing = queues[sessionId];
  if (existing === undefined || existing.length === 0) return { queues, next: null };
  const [next, ...rest] = existing;
  return { queues: withQueue(queues, sessionId, rest), next };
}

/**
 * Put a taken prompt back at the front, after a delivery that never landed.
 *
 * Only called on a rejected `write_pty` — a rejection means the bytes reached
 * no process, so this can't resend anything the tool already saw. Position 0
 * because it's still step one.
 *
 * Not capped: the entry was inside the cap a moment ago, and refusing it
 * because the user queued another one meanwhile would drop it.
 */
export function requeuePrompt(
  queues: PromptQueues,
  sessionId: number,
  prompt: string,
): PromptQueues {
  return { ...queues, [sessionId]: [prompt, ...(queues[sessionId] ?? [])] };
}

/** Drop one entry by position — the user changed their mind about step two. */
export function removeQueuedPrompt(
  queues: PromptQueues,
  sessionId: number,
  index: number,
): PromptQueues {
  const existing = queues[sessionId];
  if (existing === undefined || index < 0 || index >= existing.length) return queues;
  return withQueue(
    queues,
    sessionId,
    existing.filter((_, i) => i !== index),
  );
}

/** Drop a session's whole queue — it was closed, or the user cleared it. */
export function clearPromptQueue(queues: PromptQueues, sessionId: number): PromptQueues {
  if (queues[sessionId] === undefined) return queues;
  return withQueue(queues, sessionId, []);
}

/** An empty queue is no key at all, so `queues[id]` and "nothing" agree. */
function withQueue(queues: PromptQueues, sessionId: number, next: string[]): PromptQueues {
  if (next.length === 0) {
    const { [sessionId]: _dropped, ...rest } = queues;
    return rest;
  }
  return { ...queues, [sessionId]: next };
}

export function queuedCount(queues: PromptQueues, sessionId: number): number {
  return queues[sessionId]?.length ?? 0;
}

/** Why a session cannot hold a queue, or `null` when it can. */
export function queueUnavailableReason(
  session: Session | undefined,
  capabilities: ToolCapabilities | undefined,
): string | null {
  if (session === undefined) return 'No session selected.';
  if (session.tool === 'shell') {
    return 'A shell has no turns to queue between — its prompt is always ready.';
  }
  if (capabilities !== undefined && !capabilities.authoritative_state) {
    // Display name, not raw id: both 'claude' and 'claude-code' reach here.
    return (
      `ShibaTerm infers ${toolDisplayName(session.tool)}'s status from the screen rather than ` +
      'reading it, so it cannot tell when a turn has actually ended. Queued prompts would be ' +
      'typed at guesses.'
    );
  }
  return null;
}

/**
 * Should the next queued prompt go out on this status transition?
 *
 * Every clause is an exclusion; each is the difference between sending a
 * prompt and typing into a running agent:
 * - Into `waiting` **from `active`** only — a re-emission, a reconciliation
 *   scan, or a resumed dormant tab's "welcome back" prompt is not a turn
 *   ending, and firing on one would misfire the queue.
 * - Only when the tool's state is authoritative — a heuristic `waiting`
 *   (screen stopped changing) also describes a long tool call, which is why
 *   this exclusion matters most.
 * - Never into an approval dialog — the prompt's first keystrokes would
 *   answer it.
 * - Only when something is queued.
 */
export function shouldDeliver(args: {
  status: Session['status'];
  previous: Session['status'] | undefined;
  capabilities: ToolCapabilities | undefined;
  queued: number;
  pendingApproval?: string | null;
}): boolean {
  const { status, previous, capabilities, queued, pendingApproval } = args;
  if (status !== 'waiting' || previous !== 'active') return false;
  if (pendingApproval) return false;
  if (capabilities === undefined || !capabilities.authoritative_state) return false;
  return queued > 0;
}

/**
 * A queued prompt, as it goes to the terminal.
 *
 * A single-line prompt is typed and submitted exactly as typed. A multi-line
 * one is sent as one bracketed paste — the same wrapping a clipboard paste
 * uses — followed by a single Enter: raw newlines reach a batching TUI as
 * separate reads, so the first acts as Enter and only the text after the last
 * one survives in the prompt. `bracketedPaste` is the tab's own DECSET 2004
 * state; without the mode there is nothing to wrap in and the text goes as
 * typed.
 *
 * The newline is added here only — `pendingPrompt` leaves it to its caller,
 * since "type and submit" and "type and let me edit" are different
 * intentions, and a queue is unambiguously the first: nobody's at the
 * keyboard to press Enter.
 */
export function submittable(prompt: string, bracketedPaste = false): string {
  if (!prompt.includes('\n')) return `${prompt}\r`;
  const body = normalizePaste(prompt);
  return `${bracketedPaste ? PASTE_START + body + PASTE_END : body}\r`;
}
