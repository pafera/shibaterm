import { Channel, invoke } from '@tauri-apps/api/core';
import { useDomainStore } from '../stores/domain';
import { setOpenTabs } from '../lib/ptyBuffers';
import { deliverPromptOnFirstOutput } from '../lib/pendingPrompt';
import { logDiagnostic } from '../lib/diagnosticLog';
import { base64ToBytes } from '../lib/base64';
import { readPtyFrame } from '../lib/ptyFrame';
import { markPtyOutputBound } from '../lib/ptyOutputGate';
import { formatError } from '../lib/errors';
import { deliverPtyChunkSafely, terminalRegistry } from './ptyDelivery';
import { useTauriListenerEffect } from './useTauriListenerEffect';
import type { PtyOutputEvent } from './tauriEventTypes';

/**
 * PTY byte delivery: the `pty_output` event, and the per-window `Channel` claim that routes
 * most chunks around it.
 *
 * Two transports exist and the backend picks exactly one per chunk, so
 * nothing delivers twice: claimed-tab bytes come over the channel below;
 * `pty_output` covers what a channel can't — an unclaimed tab, or a claim
 * not yet reached the backend.
 */
export function usePtyDeliveryEvents(): void {
  useTauriListenerEffect((register) => {
    // The one place every chunk lands, whichever transport carried it.
    const deliverPtyBytes = (sessionId: number, bytes: Uint8Array) => {
      deliverPtyChunkSafely(sessionId, bytes, terminalRegistry);
      // After the write, not before: the tool's first paint signals it's past
      // the `TCSAFLUSH` that would have discarded the prompt. Here, not in
      // `TerminalTab`, since every chunk passes through here regardless of
      // whether a pane is mounted. See `lib/pendingPrompt.ts`.
      deliverPromptOnFirstOutput(sessionId);
    };

    // The third argument is the gate the startup restore waits on before it
    // spawns anything: until this listener is bound, output has nowhere to
    // land. See `lib/ptyOutputGate.ts`.
    register<PtyOutputEvent>(
      'pty_output',
      (event) => {
        const { session_id, data } = event.payload;
        deliverPtyBytes(session_id, base64ToBytes(data));
      },
      markPtyOutputBound,
    );

    // Tell the backend which tabs this window holds, so `pty_output` routes to it instead of
    // broadcasting to every window, and gate the local pre-mount buffer on the same set.
    //
    // A store subscription, not an effect on `activeTabs`: Zustand notifies
    // synchronously inside `openTab`, while an effect lands a frame later —
    // and a newly spawned session's first bytes arrive in exactly that gap,
    // where the gate would drop them.
    //
    // A NEW channel with every claim, never reused.
    //
    // Raw bytes, not JSON: an event payload has no byte type, and a channel
    // delivers the ArrayBuffer verbatim without base64 inflating the wire and
    // forcing a per-byte parse on the thread that also runs React and xterm.
    const openPtySink = () => {
      const sink = new Channel<ArrayBuffer>();
      sink.onmessage = (buffer) => {
        const frame = readPtyFrame(buffer);
        // A frame too short to hold its header cannot come from the backend, so
        // this is unreachable — dropping the chunk rather than throwing keeps a
        // corrupt one from unwinding the handler and stopping the stream.
        if (frame) deliverPtyBytes(frame.sessionId, frame.bytes);
      };
      return sink;
    };

    const syncOpenTabs = (tabIds: number[]) => {
      setOpenTabs(tabIds);
      // Logged, not notified: this fires on every tab open, close and reorder,
      // so whatever makes one call fail makes the next several fail too, and a
      // banner apiece would evict every other notification from the queue.
      invoke('set_pty_subscriptions', { tabIds, sink: openPtySink() }).catch((err) =>
        logDiagnostic('set_pty_subscriptions_failed', {
          tabCount: tabIds.length,
          detail: formatError(err),
        }),
      );
    };
    syncOpenTabs(useDomainStore.getState().activeTabs);
    const unsubscribeTabs = useDomainStore.subscribe((state, prev) => {
      // Immer keeps the reference when the slice did not change, so this fires
      // on tab open/close/reorder and not on every backend tick.
      if (state.activeTabs !== prev.activeTabs) syncOpenTabs(state.activeTabs);
    });

    return unsubscribeTabs;
  });
}
