// The fake socket the host tests drive: a `WebSocket` stand-in whose frames the
// test feeds by hand, so every ordering case is reachable without a server.
import { vi } from 'vitest';

export class FakeSocket {
  static instances: FakeSocket[] = [];
  static OPEN = 1;
  static CLOSED = 3;

  readyState = 0;
  binaryType = 'blob';
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((m: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(public url: string) {
    FakeSocket.instances.push(this);
  }

  send(frame: string): void {
    this.sent.push(frame);
  }

  close(): void {
    this.readyState = FakeSocket.CLOSED;
  }

  /** Pretend the server accepted the connection. */
  accept(): void {
    this.readyState = FakeSocket.OPEN;
    this.onopen?.();
  }

  /** Deliver one server frame (a JSON string or raw bytes). */
  deliver(data: string | Uint8Array): void {
    // Slice by byteOffset/byteLength: a view's `.buffer` is the whole
    // backing store, which for a subarray view delivers bytes the caller
    // never meant to send.
    const payload =
      typeof data === 'string'
        ? data
        : data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
    this.onmessage?.({ data: payload });
  }

  /** Pretend the socket dropped. */
  drop(): void {
    this.readyState = FakeSocket.CLOSED;
    this.onclose?.();
  }
}

/** Install the fake as the global `WebSocket` for one test. */
export function installFakeSocket(): void {
  FakeSocket.instances = [];
  (globalThis as unknown as { WebSocket: unknown }).WebSocket = FakeSocket as unknown as typeof WebSocket;
  (globalThis as unknown as { WebSocket: { OPEN: number } }).WebSocket.OPEN = FakeSocket.OPEN;
}

/** The last socket the code under test opened. */
export function latestSocket(): FakeSocket {
  const socket = FakeSocket.instances[FakeSocket.instances.length - 1];
  if (!socket) throw new Error('no socket was opened');
  return socket;
}

/** A transport whose token lookup and reconnect timers are inert. */
export function fakeTimers(): void {
  vi.useFakeTimers();
}
