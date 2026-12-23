/**
 * The wire frame for PTY bytes arriving over a `Channel`. One channel per window carries every
 * session, so a chunk must say which one: an 8-byte little-endian session id ahead of the
 * bytes. Same machine, no network byte order, and the id is an `i64` that must round-trip
 * exactly.
 */

/** Bytes of session id ahead of the payload. Must match `SESSION_ID_HEADER_BYTES`. */
export const SESSION_ID_HEADER_BYTES = 8;

export interface PtyFrame {
  sessionId: number;
  bytes: Uint8Array;
}

/**
 * Split a framed chunk, or return null when it's too short to carry a header.
 *
 * Null rather than throwing: this runs on every chunk on the render thread, and a malformed
 * frame must cost one dropped chunk, not an exception that unwinds the channel handler. A
 * frame this short can't come, so reaching here means something's already wrong.
 *
 * `Number`, not `bigint`, for the id — every other id in this codebase is a
 * `number`, ids stay far below `Number.MAX_SAFE_INTEGER`, and this keeps the
 * type the registry and buffers are keyed by.
 */
export function readPtyFrame(buffer: ArrayBufferLike): PtyFrame | null {
  if (buffer.byteLength < SESSION_ID_HEADER_BYTES) return null;
  const view = new DataView(buffer as ArrayBuffer, 0, SESSION_ID_HEADER_BYTES);
  return {
    sessionId: Number(view.getBigInt64(0, true)),
    // A view over the same memory, not a copy — copying every chunk would
    // reintroduce the per-byte work the channel exists to remove. Safe because
    // the transport never reuses the buffer (each message is its own
    // `ArrayBuffer`), not because the consumer is synchronous: `Terminal.write`
    // queues into xterm's `WriteBuffer` and returns, so this view is still
    // being read after the caller has moved on.
    bytes: new Uint8Array(buffer as ArrayBuffer, SESSION_ID_HEADER_BYTES),
  };
}
