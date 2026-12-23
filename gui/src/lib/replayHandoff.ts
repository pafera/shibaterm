import { invoke } from '@tauri-apps/api/core';
import { base64ToBytes } from './base64';
import { drainPtyChunks, MAX_BUFFERED_BYTES_PER_TAB } from './ptyBuffers';
import type { TabId } from '../types';

/** The slice of an xterm `Terminal` a replay needs. */
export interface ReplayTarget {
  readonly cols: number;
  readonly rows: number;
  /** `cb`, when passed, fires after xterm has drained the write. */
  write(data: Uint8Array, cb?: () => void): void;
}

/**
 * Marks where restored history ends and the live screen begins — without it,
 * replayed output is indistinguishable from the program printing it again.
 * Dim (SGR 2) and reset immediately, so it reads as chrome and can't leak
 * styling into what the replay paints next.
 */
export const SCROLLBACK_SEPARATOR =
  '\x1b[2m— restored from this session\u2019s transcript —\x1b[0m\r\n';

const TEXT_ENCODER = new TextEncoder();

/**
 * Convert stored transcript text for writing into xterm. Backend already
 * strips ANSI at write time, so this only fixes line endings: the transcript
 * stores `\n`, but xterm needs `\r\n` or each line starts where the previous
 * one ended, producing a staircase.
 */
export function encodeScrollback(text: string): Uint8Array {
  const normalised = text.replace(/\r?\n/g, '\r\n');
  const withTrailingBreak = normalised.endsWith('\r\n') ? normalised : `${normalised}\r\n`;
  return TEXT_ENCODER.encode(withTrailingBreak + SCROLLBACK_SEPARATOR);
}

export interface ReplayHandoff {
  /**
   * Take a chunk of live PTY output; held until the replay settles, then
   * written through. `done` fires once xterm has processed the chunk (both
   * for held and pass-through chunks), so the caller can drive per-tab
   * credit through xterm's `write(data, cb)` API.
   */
  accept(data: Uint8Array, done?: () => void): void;
  /**
   * Request the replay and release the queue behind it. Call once, after the
   * terminal is fitted — the replay is laid out for `cols`/`rows` as read now.
   */
  begin(): void;
  /** The terminal is going away; stop writing into it. */
  dispose(): void;
}

/**
 * Repaint a pane from the backend's tracked screen without overwriting newer output. A pane
 * that mounts against an already-running process (watchdog reload, LRU unmount, sidebar
 * reattach) starts blank — a PTY is a stream, not a document, so nothing replays it on its
 * own. `get_pty_replay` returns the screen the monitor's emulator has been tracking.
 *
 * Three rules keep the handoff safe (asserted in `replayHandoff.test.ts`):
 * 1. Live bytes queue until the replay settles, so it can't overwrite newer output.
 * 2. The replay is always applied when the backend has one, then whatever queued while it was
 *    in flight is flushed after it. There is no sequence number on a chunk to say whether it
 *    already landed in the answer, so a chunk that did may render twice — better than the
 *    alternative this replaced, which threw the replay away instead and left the screen at an
 *    arbitrary offset into raw output.
 * 3. Taking the replay drops the pre-mount buffer — those chunks predate the
 *    request and are already in the ring the replay was rendered from.
 */
interface QueuedChunk {
  data: Uint8Array;
  /** Fires once the chunk is drained through xterm; undefined when the caller had no interest. */
  done?: () => void;
}

export function createReplayHandoff(terminal: ReplayTarget, tabId: TabId): ReplayHandoff {
  // null = settled, write straight through — the state this spends nearly all its life in.
  let queued: QueuedChunk[] | null = [];
  // Running byte total for `queued`, so the cap enforced below stays O(1) amortized. Cap is
  // `MAX_BUFFERED_BYTES_PER_TAB` — same ceiling `ptyBuffers` uses, since a replay still in
  // flight is the same "held pre-render" shape. Without it a slow replay absorbed unbounded
  // live output before xterm's own 50 MB discard would fire.
  let queuedBytes = 0;
  let disposed = false;

  const flush = () => {
    if (disposed) {
      // Fire pending `done` callbacks so the credit path still closes.
      queued?.forEach((chunk) => chunk.done?.());
      queued = null;
      queuedBytes = 0;
      return;
    }
    const pending = queued ?? [];
    queued = null;
    queuedBytes = 0;
    pending.forEach((chunk) => terminal.write(chunk.data, chunk.done));
  };

  return {
    accept(data, done) {
      if (queued) {
        queued.push({ data, done });
        queuedBytes += data.length;
        // Drop oldest so the newest chunk (the on-screen state) always
        // survives; keep the last one even if it alone exceeds the cap.
        while (queuedBytes > MAX_BUFFERED_BYTES_PER_TAB && queued.length > 1) {
          const dropped = queued.shift()!;
          queuedBytes -= dropped.data.length;
          // Fire the dropped chunk's credit-grant so the reader keeps flowing.
          dropped.done?.();
        }
      } else terminal.write(data, done);
    },

    begin() {
      // Drain before the request so pre-mount output is a fixed set; later chunks go to `queued`.
      const buffered = drainPtyChunks(tabId);

      // Requests go out together but are written in order: scrollback then
      // screen — the screen replay is absolute-positioned, so writing it
      // first would let history paint over it. Scrollback failure resolves
      // to null rather than rejecting, so it never costs the screen replay.
      const scrollback = invoke<string | null>('get_pty_scrollback', {
        sessionId: tabId,
      }).catch(() => null);
      // Catch here, not only in the chain below (attaches a turn later) — a
      // rejection in that gap would be unhandled. null falls through to the
      // same branch: pre-mount buffer becomes the only early output.
      const replay = invoke<string | null>('get_pty_replay', {
        sessionId: tabId,
        cols: terminal.cols,
        rows: terminal.rows,
      }).catch(() => null);

      scrollback
        .then((text) => {
          if (disposed || !text) return;
          terminal.write(encodeScrollback(text));
        })
        .then(() => replay)
        .then((encoded) => {
          if (disposed) return;
          if (encoded) {
            // Applied unconditionally: whatever queued while this was in
            // flight flushes right after, via `.finally(flush)` below.
            terminal.write(base64ToBytes(encoded));
          } else {
            buffered.forEach((chunk) => terminal.write(chunk));
          }
        })
        .catch(() => {
          // No replay — pre-mount buffer is the only early output.
          if (!disposed) buffered.forEach((chunk) => terminal.write(chunk));
        })
        .finally(flush);
    },

    dispose() {
      // Prevents in-flight replay callbacks writing into a disposed terminal.
      disposed = true;
    },
  };
}
