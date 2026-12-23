import { useCallback, useEffect, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { subscribeToDomainEvents } from '../stores/domainEvents';
import { useUiStore } from '../stores/ui';
import { deliverTextToPty } from '../lib/terminalIo';
import { shouldDeliver, submittable } from '../lib/promptQueue';
import { wantsBracketedPaste } from '../lib/terminalModes';
import { logRejection } from '../lib/diagnosticLog';
import type { ToolCapabilities } from '../types';
import { useDomainStore } from '../stores/domain';

/**
 * Deliver one queued prompt each time a session finishes a turn.
 *
 * The decision lives in `lib/promptQueue.shouldDeliver`; this hook is the
 * wiring — subscribes to the domain event, holds the capability matrix the
 * decision needs, writes to the PTY.
 *
 * Not the store's own event handler: the store's `session-status-changed`
 * case runs synchronously inside `setState`, the wrong place for a PTY write
 * (an irreversible side effect) or an IPC fetch (the capability matrix). The
 * store owns the queue; this owns the sending.
 *
 * Delivery is at-most-once by construction: `takeNextPrompt` removes the
 * entry as it hands it over, so a prompt can't be resent on every later turn.
 * It must not become at-most-zero either — a rejected `write_pty` delivered
 * no bytes, so the entry goes back to the front of the queue instead of
 * being lost.
 */
export function usePromptQueue(): void {
  // A ref rather than state: nothing renders from this, and the subscription
  // below is registered once and must read the latest value when it fires.
  const capabilities = useRef<Map<string, ToolCapabilities>>(new Map());
  // The fetch in flight, if any. Shared by the mount-time load and every
  // retry, so a burst of finishing turns is still one PATH walk.
  const inflight = useRef<Promise<void> | null>(null);

  /**
   * (Re)load the capability matrix.
   *
   * Retried on a miss rather than fetched once: an empty matrix makes
   * `shouldDeliver` false for every session, which silences the queue for the
   * whole run — a tool whose capability was added after startup (or a fetch
   * that lost a slow PATH walk) would never deliver anything.
   */
  const load = useCallback((): Promise<void> => {
    const running = inflight.current;
    if (running !== null) return running;
    const started = invoke<ToolCapabilities[]>('list_tool_capabilities')
      .then((list) => {
        if (Array.isArray(list)) capabilities.current = new Map(list.map((c) => [c.id, c]));
      })
      .catch(logRejection('list_tool_capabilities'))
      .finally(() => {
        inflight.current = null;
      });
    inflight.current = started;
    return started;
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(
    () =>
      subscribeToDomainEvents((event) => {
        if (event.type !== 'session-status-changed') return;
        const { sessionId, status: announced, previous } = event;

        const tryDeliver = () => {
          // Re-read everything: this may run after a capability fetch, by
          // which time the turn it was queued for may be over — or a new one
          // started, which is the state a prompt must never be typed into.
          const session = useDomainStore.getState().sessions.find((s) => s.id === sessionId);
          if (session === undefined || session.status !== announced) return;
          const ui = useUiStore.getState();
          if (
            !shouldDeliver({
              status: session.status,
              previous,
              capabilities: capabilities.current.get(session.tool),
              queued: ui.promptQueues[sessionId]?.length ?? 0,
              pendingApproval: session.pending_approval,
            })
          ) {
            return;
          }
          const next = ui.takeNextPrompt(sessionId);
          if (next === null) return;
          // Submitted, not merely typed — nobody's at the keyboard to press
          // Enter. A multi-line prompt goes as one bracketed paste (see
          // `promptQueue.submittable`) so its newlines don't submit early. Put
          // back if the write failed; at-most-once survives since the tool never
          // saw an undelivered byte.
          void deliverTextToPty(sessionId, submittable(next, wantsBracketedPaste(sessionId))).then(
            (delivered) => {
              if (!delivered) useUiStore.getState().requeuePrompt(sessionId, next);
            },
          );
        };

        const queued = useUiStore.getState().promptQueues[sessionId]?.length ?? 0;
        const session = useDomainStore.getState().sessions.find((s) => s.id === sessionId);
        if (session === undefined) return;
        if (queued > 0 && !capabilities.current.has(session.tool)) {
          void load().then(tryDeliver);
          return;
        }
        tryDeliver();
      }),
    [load],
  );
}
