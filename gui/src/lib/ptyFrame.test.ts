import { describe, expect, it } from 'vitest';
import { SESSION_ID_HEADER_BYTES, readPtyFrame } from './ptyFrame';

/**
 * The two are the only places the layout is written down, so they are the two places it can
 * drift.
 */
function frame(sessionId: bigint, body: number[]): ArrayBuffer {
  const buffer = new ArrayBuffer(SESSION_ID_HEADER_BYTES + body.length);
  new DataView(buffer).setBigInt64(0, sessionId, true);
  new Uint8Array(buffer, SESSION_ID_HEADER_BYTES).set(body);
  return buffer;
}

describe('readPtyFrame', () => {
  it('reads the little-endian session id ahead of the bytes', () => {
    const decoded = readPtyFrame(frame(4242n, [104, 105]));
    expect(decoded).not.toBeNull();
    expect(decoded!.sessionId).toBe(4242);
    expect(Array.from(decoded!.bytes)).toEqual([104, 105]);
  });

  it('round-trips a negative id', () => {
    // Supporting-terminal tabs carry negative ids, so a reader that assumed
    // unsigned would route every shell tab's output to a session that does not
    // exist — and the terminal would simply stop printing.
    expect(readPtyFrame(frame(-7n, [1]))!.sessionId).toBe(-7);
  });

  it('returns an empty body for a header-only frame', () => {
    const decoded = readPtyFrame(frame(1n, []));
    expect(decoded!.bytes).toHaveLength(0);
  });

  it('drops a frame too short to hold a header rather than throwing', () => {
    // Unreachable from the backend, which always writes the header. Dropping
    // one chunk beats an exception that unwinds the channel handler and takes
    // the rest of the stream with it.
    expect(readPtyFrame(new ArrayBuffer(0))).toBeNull();
    expect(readPtyFrame(new ArrayBuffer(SESSION_ID_HEADER_BYTES - 1))).toBeNull();
  });

  it('views the payload without copying it', () => {
    // The whole point of the channel is to keep per-byte work off the render
    // thread; a copy per chunk would put some of it back.
    const buffer = frame(9n, [1, 2, 3]);
    const decoded = readPtyFrame(buffer)!;
    expect(decoded.bytes.buffer).toBe(buffer);
    expect(decoded.bytes.byteOffset).toBe(SESSION_ID_HEADER_BYTES);
  });
});
