// `@tauri-apps/api/core` over the host transport. The front end uses
// `invoke` (208 call sites) and `Channel` (the one PTY claim in
// `usePtyDeliveryEvents`). Rejections arrive as the host produced them —
// the `err` value verbatim, string or object — and are never wrapped.
import { registerChannel, transport } from './transport';

/** A listener the host can revoke, as Tauri's plugin APIs return. */
export type PluginListener = { unregister(): Promise<void> };

/** Tauri's invoke argument shapes: a JSON object, or a raw byte body. */
export type InvokeArgs = Record<string, unknown> | number[] | ArrayBuffer | ArrayBufferView;

export interface InvokeOptions {
  headers?: HeadersInit;
}

let nextChannelId = 1;

/**
 * A Tauri Channel: the host sends binary frames addressed to `id`, and the
 * payload lands in `onmessage`. Ids come from a counter starting at 1 and
 * increment per construction, so every claim constructs a fresh Channel —
 * reusing one revokes the JS callback in real Tauri (see
 * `usePtyDeliveryEvents`), and a fresh id per construction is what keeps a
 * re-claim from unregistering the window's live sink.
 */
export class Channel<T = unknown> {
  readonly id: number;
  onmessage: ((response: T) => void) | null = null;

  constructor(onmessage?: (response: T) => void) {
    this.id = nextChannelId++;
    if (onmessage) this.onmessage = onmessage;
    registerChannel(this.id, (payload) => {
      this.onmessage?.(payload as T);
    });
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Replace every `Channel` in the args (top level, nested plain objects and
 * arrays, recursively) with its wire marker `{"__channel_id": <id>}`; the
 * server builds the sink from the marker before dispatch. Exported for the
 * tests.
 */
export function substituteChannels(args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    out[key] = substituteValue(value);
  }
  return out;
}

function substituteValue(value: unknown): unknown {
  if (value instanceof Channel) return { __channel_id: value.id };
  if (Array.isArray(value)) return value.map(substituteValue);
  if (isPlainObject(value)) return substituteChannels(value);
  return value;
}

/** The raw-body bytes of an invoke, or null when `args` is a JSON shape. */
function rawBytes(args: unknown): Uint8Array | null {
  if (args instanceof Uint8Array) return args;
  if (args instanceof ArrayBuffer) return new Uint8Array(args);
  if (ArrayBuffer.isView(args)) {
    return new Uint8Array(args.buffer, args.byteOffset, args.byteLength);
  }
  return null;
}

function headersToRecord(headers: HeadersInit | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  if (headers instanceof Headers) {
    headers.forEach((value, name) => {
      out[name] = value;
    });
    return out;
  }
  if (Array.isArray(headers)) {
    for (const [name, value] of headers) out[name] = value;
    return out;
  }
  for (const [name, value] of Object.entries(headers)) out[name] = String(value);
  return out;
}

/**
 * Invoke a host command. A byte-view argument is the Tauri v2 raw-body
 * form (`invoke('write_pty', bytes, {headers})`): those calls never ride
 * the WS JSON frame. `write_pty` goes out as a binary frame on the socket, so
 * keystrokes keep their order; the rest POST to `/invoke/<cmd>` with the
 * call's headers (see `transport.requestRaw`). Everything else is a JSON request
 * with Channel args substituted.
 */
export function invoke<T>(cmd: string, args?: InvokeArgs, options?: InvokeOptions): Promise<T> {
  const raw = rawBytes(args);
  if (raw !== null) {
    const sessionId = Number(headersToRecord(options?.headers)['x-session-id']);
    if (cmd === 'write_pty' && Number.isSafeInteger(sessionId)) {
      return transport().writePty(sessionId, raw) as Promise<T>;
    }
    return transport().requestRaw(cmd, raw, headersToRecord(options?.headers)) as Promise<T>;
  }
  if (args !== undefined && !Array.isArray(args) && !isPlainObject(args)) {
    throw new TypeError(
      `invoke('${cmd}'): args must be a plain object, an array, or raw bytes; got ${typeof args}`,
    );
  }
  const plain = isPlainObject(args) ? args : {};
  return transport().request(cmd, substituteChannels(plain)) as Promise<T>;
}
