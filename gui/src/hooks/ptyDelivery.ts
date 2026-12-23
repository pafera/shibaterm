import { invoke } from '@tauri-apps/api/core';
import { appendPtyChunk } from '../lib/ptyBuffers';
import { terminalBracketedPasteRegistry } from '../lib/terminalModes';
import { formatError } from '../lib/errors';
import { logDiagnostic } from '../lib/diagnosticLog';

// Registry of xterm.js terminal write callbacks, keyed by tab ID.
// TerminalTab components register themselves here on mount. The optional
// `done` fires when xterm has processed the write; the delivery path uses
// it to grant PTY output credit — see `deliverPtyChunkSafely`.
export type TerminalWrite = (data: Uint8Array, done?: () => void) => void;
export const terminalRegistry = new Map<number, TerminalWrite>();

// Registry of viewport-snapshot readers, keyed by tab ID: current on-screen
// lines as plain text. Overview uses these to thumbnail each open tab
// without a second live xterm/WebGL context per block (WKWebView's
// ~16-context ceiling). Unmounted tabs have no entry, so Overview falls back
// to a metadata-only block.
export const terminalSnapshotRegistry = new Map<number, () => string[]>();

// Registry of focus callbacks, keyed by tab ID. Overview focuses itself on
// open so keystrokes don't leak into the hidden PTY; on close via Escape it
// calls the active tab's entry to hand focus back.
export const terminalFocusRegistry = new Map<number, () => void>();

/** The per-tab handles a mounted `TerminalTab` publishes. */
export interface TerminalHandles {
  /** Accept a chunk of PTY output; `done` fires when xterm has processed it. */
  write: TerminalWrite;
  /** Current on-screen lines, for the Overview thumbnail. */
  snapshot: () => string[];
  /** Move keyboard focus into this terminal. */
  focus: () => void;
  /** Whether the foreground program has enabled bracketed paste. */
  bracketedPaste: () => boolean;
}

// Bytes granted per session since the last flush, batched to one
// `grant_pty_credit` invoke per session per task instead of one per chunk.
// A macrotask, not an animation frame: a hidden or minimised window may
// never run rAF, and credit that never flushes stalls the session for good.
const pendingCredit = new Map<number, number>();
let creditFlushScheduled = false;

function flushPtyCredit(): void {
  creditFlushScheduled = false;
  for (const [sid, bytes] of pendingCredit) {
    invoke('grant_pty_credit', { sessionId: sid, bytes }).catch(() => {
      // Grant failure would only delay the reader; retries land with the
      // next chunk. No user remedy, so this stays quiet.
    });
  }
  pendingCredit.clear();
}

function grantPtyCreditBatched(sessionId: number, bytes: number): void {
  pendingCredit.set(sessionId, (pendingCredit.get(sessionId) ?? 0) + bytes);
  if (!creditFlushScheduled) {
    creditFlushScheduled = true;
    setTimeout(flushPtyCredit, 0);
  }
}

/**
 * Deliver `bytes` for `sessionId` to the mounted terminal, or to the pre-mount buffer if none
 * exists. Even a throwing or dropped write still counts as "handled", or the reader stalls.
 *
 * The try/catch is load-bearing: xterm.js 5.5 throws `write data discarded`
 * once 50 MB is pending, and this used to unwind the Tauri event listener,
 * unregistering it and creating mid-stream holes. The listener stays up now
 * and future chunks keep flowing while the discard sorts itself out.
 *
 * Exported so `deliverPtyChunkSafely.test.ts` can pin the throw-does-not-unwind
 * rule and the credit-grant callback without standing up the whole hook.
 */
export function deliverPtyChunkSafely(
  sessionId: number,
  bytes: Uint8Array,
  registry: Map<number, TerminalWrite>,
  options?: {
    grantCredit?: (sessionId: number, bytes: number) => void;
    onError?: (sessionId: number, err: unknown) => void;
  },
): void {
  const grant = options?.grantCredit ?? grantPtyCreditBatched;
  const onError =
    options?.onError ??
    ((sid, err) => logDiagnostic('pty_write_threw', { sessionId: sid, detail: formatError(err) }));
  const write = registry.get(sessionId);
  const done = () => grant(sessionId, bytes.length);
  try {
    if (write) {
      write(bytes, done);
    } else {
      // Granted whether or not this window keeps the chunk: a session no
      // window shows is discarded by every window, and if none acknowledged
      // it the reader would stop emitting for good. Over-granting is
      // harmless; the backend floors outstanding credit at zero.
      appendPtyChunk(sessionId, bytes);
      done();
    }
  } catch (err) {
    onError(sessionId, err);
    // Grant anyway: the reader waits on outstanding credit, and a discarded
    // chunk still counts as handled — otherwise the stream stalls forever.
    done();
  }
}

/**
 * Publish a tab's handles in every registry; the returned function withdraws
 * them.
 *
 * One call, not a `Map.set` per registry at mount and a `Map.delete` per
 * registry at teardown: a missing delete pins a disposed xterm — and its
 * scrollback buffer — live in a module-scope map until WebContent memory
 * notices. Deriving removal from registration makes the pair impossible to get
 * wrong.
 */
export function registerTerminal(tabId: number, handles: TerminalHandles): () => void {
  terminalRegistry.set(tabId, handles.write);
  terminalSnapshotRegistry.set(tabId, handles.snapshot);
  terminalFocusRegistry.set(tabId, handles.focus);
  terminalBracketedPasteRegistry.set(tabId, handles.bracketedPaste);
  return () => {
    terminalRegistry.delete(tabId);
    terminalSnapshotRegistry.delete(tabId);
    terminalFocusRegistry.delete(tabId);
    terminalBracketedPasteRegistry.delete(tabId);
  };
}
