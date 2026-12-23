// The IPC channel: one WebSocket to the loopback server inside the
// shibaterm process, plus one HTTP route for raw-body invokes. Everything
// the front end can do goes through `request()` / `requestRaw()`; events
// arrive on the same socket.
//
// Frame shapes: request  {"id":<u64>,"cmd":"<name>","args":{...}} reply
// {"id":<u64>,"ok":<value>} | {"id":<u64>,"err":<rejection>} event
// {"event":"<name>","payload":<value>} binary   byte 0 = 1, bytes 1-4 = channel id (u32 LE),
// rest = one Tauri
//            Channel payload verbatim (for PTY: 8-byte LE session id + chunk)
// write    byte 0 = 2, then id, session id, PTY input (see `writePty`)
// raw      HTTP POST /invoke/<cmd>, body = raw bytes
//            (save_clipboard_image); the server answers 200 either way with
//            the strict envelope `{"ok":<value>}` / `{"err":<rejection>}`.

export type EventHandler = (payload: unknown) => void;
export type ChannelHandler = (payload: ArrayBuffer) => void;

// The one call into the webview module. `webview.ts` imports `listen` from
// `./event`, which imports here, so this is a cycle; both sides are hoisted
// function declarations used only after module evaluation, which ESM resolves.
import { setNativeHost } from './webview';
import { listen } from './event';

type Pending = {
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
};

const TOKEN_KEY = 'shibaterm.token';
const LABEL_KEY = 'shibaterm.label';
const RECONNECT_MIN_MS = 250;
const RECONNECT_MAX_MS = 5000;
const CHANNEL_FRAME_TAG = 1;
const WRITE_FRAME_TAG = 2;
export const MAX_IN_FLIGHT = 64;
// One PTY sink per tab-set change and nothing revokes them. Old ones are kept
// for a while: claims can be applied out of order by the host.
export const MAX_CHANNELS = 64;

let capturedLabel = '';

/**
 * The token comes from the launch URL fragment (`#token=<hex>&label=<l>`),
 * then from sessionStorage so a reload keeps it. The fragment is dropped
 * from the address bar either way: a token in a visible URL ends up in a
 * screenshot. The window label is captured the same way (module state, so
 * `getCurrentWindow().label` keeps working after the fragment is stripped).
 */
export function readToken(): string {
  const hash = window.location.hash;
  let token = '';
  let label = '';
  if (hash.startsWith('#')) {
    const params = new URLSearchParams(hash.slice(1));
    token = params.get('token') ?? '';
    label = params.get('label') ?? '';
  }
  if (label) capturedLabel = label;
  // On a reload the fragment is gone; the persisted label keeps the
  // window's `label` query correct, exactly like the token.
  if (!capturedLabel) capturedLabel = window.sessionStorage.getItem(LABEL_KEY) ?? '';
  if (capturedLabel) window.sessionStorage.setItem(LABEL_KEY, capturedLabel);
  if (!token) token = window.sessionStorage.getItem(TOKEN_KEY) ?? '';
  if (token) window.sessionStorage.setItem(TOKEN_KEY, token);
  if (hash)
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  return token;
}

/** The window label from the launch fragment (`''` until one was captured). */
export function windowLabel(): string {
  return capturedLabel;
}

/** Test seam: set the captured label without a launch fragment. */
export function setWindowLabelForTest(label: string): void {
  capturedLabel = label;
}

/** Test seam: forget the captured label (a reload's fresh module state). */
export function resetWindowLabelForTest(): void {
  capturedLabel = '';
}

/**
 * The pre-envelope raw-route shape: the server answered 200 with the
 * rejection value itself (`{"kind": "...", "details": {...}}` for a
 * `ShibatermError`), so that object was how a failure was recognised.
 * Kept only as the fallback for a body carrying neither `ok` nor `err`;
 * the strict envelope (see `requestRaw`) is the primary settle path.
 */
function isRouterRejection(value: unknown): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  return (
    keys.length === 2 &&
    typeof (value as { kind?: unknown }).kind === 'string' &&
    'details' in (value as Record<string, unknown>)
  );
}

export class Transport {
  private socket: WebSocket | null = null;
  private nextId = 1;
  private pending = new Map<number, Pending>();
  // Ids in `pending` that are PTY writes; they do not use request slots.
  private writes = new Set<number>();
  private handlers = new Map<string, Set<EventHandler>>();
  private channels = new Map<number, ChannelHandler>();
  private queue: (string | Uint8Array<ArrayBuffer>)[] = [];
  private backoff = RECONNECT_MIN_MS;
  private closed = false;
  private token = '';
  // Bumped on every loss/close: a stale socket's late onerror/onclose pair
  // must not reject or reschedule a second time.
  private generation = 0;

  constructor(
    private readonly url?: string,
    private readonly rawUrl?: string,
  ) {}

  open(): void {
    if (this.socket || this.closed) return;
    this.token = this.token || readToken();
    const label = windowLabel();
    const target =
      this.url ??
      `ws://${window.location.host}/ipc?token=${encodeURIComponent(this.token)}` +
        (label ? `&label=${encodeURIComponent(label)}` : '');
    const socket = new WebSocket(target);
    socket.binaryType = 'arraybuffer';
    this.socket = socket;
    socket.onopen = () => {
      this.backoff = RECONNECT_MIN_MS;
      // Native-host presence arrives as the server's `host:ready` event
      // (see `installNativeHostReporting`), not an invoke reply: there is
      // no `host:ready` invoke arm on the server.
      const queued = this.queue;
      this.queue = [];
      for (const frame of queued) socket.send(frame);
    };
    socket.onmessage = (message: MessageEvent) => this.receive(message.data);
    const gen = this.generation;
    socket.onclose = () => {
      if (gen === this.generation) this.lose();
    };
    socket.onerror = () => {
      if (gen === this.generation) this.lose();
    };
  }

  close(): void {
    this.closed = true;
    this.generation++;
    const socket = this.socket;
    this.socket = null;
    socket?.close();
    this.queue = [];
    for (const [, entry] of this.pending) entry.reject('connection to the shibaterm host was lost');
    this.pending.clear();
    this.writes.clear();
  }

  request(cmd: string, args: Record<string, unknown> = {}): Promise<unknown> {
    if (this.pending.size - this.writes.size >= MAX_IN_FLIGHT) {
      return Promise.reject('too many requests in flight');
    }
    const id = this.nextId++;
    const frame = JSON.stringify({ id, cmd, args });
    return new Promise<unknown>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      const socket = this.socket;
      if (socket && socket.readyState === WebSocket.OPEN) socket.send(frame);
      else if (socket) this.queue.push(frame);
      else {
        this.queue.push(frame);
        this.open();
      }
    });
  }

  /**
   * Write bytes to a PTY on the socket: `[2][id u64 LE][session i64 LE][bytes]`.
   * One ordered stream; parallel POSTs could overtake each other.
   */
  writePty(sessionId: number, bytes: Uint8Array): Promise<unknown> {
    const id = this.nextId++;
    const frame = new Uint8Array(17 + bytes.length);
    const view = new DataView(frame.buffer);
    frame[0] = WRITE_FRAME_TAG;
    view.setBigUint64(1, BigInt(id), true);
    view.setBigInt64(9, BigInt(sessionId), true);
    frame.set(bytes, 17);
    this.writes.add(id);
    return new Promise<unknown>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      const socket = this.socket;
      if (socket && socket.readyState === WebSocket.OPEN) socket.send(frame);
      else {
        this.queue.push(frame);
        this.open();
      }
    });
  }

  /**
   * One raw-body invoke: POST the bytes to `/invoke/<cmd>` with the call's
   * headers plus the gate token. The server answers the strict envelope
   * `{"ok":<value>}` / `{"err":<rejection>}` and the promise settles from
   * the envelope keys, exactly as a WS reply settles it. A body with
   * neither key falls back to the pre-envelope shape (the rejection object
   * itself, else the value verbatim).
   */
  async requestRaw(
    cmd: string,
    body: Uint8Array,
    headers: Record<string, string> = {},
  ): Promise<unknown> {
    const target =
      this.rawUrl ??
      `http://${window.location.host}/invoke/${encodeURIComponent(cmd)}?label=${encodeURIComponent(windowLabel())}`;
    const initHeaders = new Headers(headers);
    initHeaders.set('X-Shiba-Token', this.token || readToken());
    const response = await fetch(target, {
      method: 'POST',
      headers: initHeaders,
      body: body as BodyInit,
    });
    const text = await response.text();
    if (text === '') {
      if (!response.ok) throw `invoke ${cmd} failed: HTTP ${response.status}`;
      return null;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      if (!response.ok) throw `invoke ${cmd} failed: HTTP ${response.status}`;
      return text;
    }
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      const envelope = parsed as Record<string, unknown>;
      if ('ok' in envelope) return envelope.ok;
      if ('err' in envelope) throw envelope.err;
    }
    if (!response.ok || isRouterRejection(parsed)) throw parsed;
    return parsed;
  }

  /** Register a handler for one event name; the returned fn unregisters it. */
  on(event: string, handler: EventHandler): () => void {
    let set = this.handlers.get(event);
    if (!set) {
      set = new Set();
      this.handlers.set(event, set);
    }
    set.add(handler);
    return () => {
      set!.delete(handler);
      if (set!.size === 0) this.handlers.delete(event);
    };
  }

  /** Fan one event out to its handlers; one throwing listener starves no other. */
  dispatch(event: string, payload: unknown): void {
    const set = this.handlers.get(event);
    if (!set) return;
    for (const handler of [...set]) {
      try {
        handler(payload);
      } catch {
        // Isolated: a listener's throw must not block the rest of the fan-out.
      }
    }
  }

  /** Route Channel payloads by id; the returned fn unregisters the handler. */
  registerChannel(id: number, handler: ChannelHandler): () => void {
    this.channels.set(id, handler);
    const oldest = this.channels.keys().next();
    if (this.channels.size > MAX_CHANNELS && !oldest.done) this.channels.delete(oldest.value);
    return () => this.unregisterChannel(id);
  }

  unregisterChannel(id: number): void {
    this.channels.delete(id);
  }

  private receive(data: unknown): void {
    if (typeof data === 'string') {
      this.receiveJson(data);
      return;
    }
    if (data instanceof ArrayBuffer) this.receiveBinary(new Uint8Array(data));
  }

  private receiveJson(text: string): void {
    let frame: Record<string, unknown>;
    try {
      frame = JSON.parse(text) as Record<string, unknown>;
    } catch {
      return;
    }
    if (typeof frame.event === 'string') {
      this.dispatch(frame.event, frame.payload);
      return;
    }
    const id = frame.id;
    if (typeof id !== 'number') return;
    const entry = this.pending.get(id);
    if (!entry) return;
    this.pending.delete(id);
    this.writes.delete(id);
    if ('ok' in frame) entry.resolve(frame.ok);
    else entry.reject(frame.err);
  }

  /**
   * A Channel frame is binary: byte 0 tags it, bytes 1-4 hold the channel
   * id (u32 LE), and the rest is the one Tauri Channel payload, delivered
   * to that channel's `onmessage` as an ArrayBuffer. Binary frames are
   * never reshaped into `pty_output` here — the text-event path carries
   * unclaimed tabs, channels carry claimed ones.
   */
  private receiveBinary(bytes: Uint8Array): void {
    if (bytes.length < 5 || bytes[0] !== CHANNEL_FRAME_TAG) return;
    const id = new DataView(bytes.buffer, bytes.byteOffset + 1, 4).getUint32(0, true);
    const handler = this.channels.get(id);
    if (!handler) return;
    handler(bytes.slice(5).buffer);
  }

  private lose(): void {
    this.generation++;
    this.socket = null;
    // The helper may have died with the socket: DOM drag handling must
    // resume until a reconnect replays `host:ready` (see installNativeHostReporting).
    setNativeHost(false);
    // Queued frames belong to the dead connection's rejected promises;
    // flushing them on reconnect would execute them late.
    this.queue = [];
    for (const [, entry] of this.pending) entry.reject('connection to the shibaterm host was lost');
    this.pending.clear();
    this.writes.clear();
    if (this.closed) return;
    const delay = this.backoff;
    this.backoff = Math.min(this.backoff * 2, RECONNECT_MAX_MS);
    window.setTimeout(() => this.open(), delay);
  }
}

let shared: Transport | null = null;

/** The process-wide transport; the first call opens the socket. */
export function transport(): Transport {
  if (!shared) {
    shared = new Transport();
    shared.open();
    installNativeHostReporting();
    installNavGuard();
  }
  return shared;
}

/** Register a Channel handler on the shared transport (used by `core.ts`). */
export function registerChannel(id: number, handler: ChannelHandler): () => void {
  return transport().registerChannel(id, handler);
}

/** Drop a Channel handler from the shared transport. */
export function unregisterChannel(id: number): void {
  transport().unregisterChannel(id);
}

/** Reset for tests: drop the singleton without touching the DOM. */
export function resetTransport(): void {
  shared?.close();
  shared = null;
}

/** Test seam: install a transport the test owns (so its socket is observable). */
export function setTransportForTest(t: Transport): void {
  shared = t;
}

/**
 * Whether a native helper window is in front of us, learned from the
 * `host:ready` EVENT the server emits when the helper reports ready
 * (there is no `host:ready` invoke arm). The initial assumption is
 * browser mode; the event corrects it whenever the helper (re)reports.
 */
function installNativeHostReporting(): void {
  void listen<{ native?: boolean }>('host:ready', (e) => {
    setNativeHost(e.payload?.native === true);
  }).catch(() => undefined);
}

/**
 * Navigation off the app's origin is refused. In a browser that guard is a
 * capture-phase click listener, because the page can navigate itself.
 */
function installNavGuard(): void {
  document.addEventListener(
    'click',
    (event) => {
      const target = event.target as Element | null;
      const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!anchor) return;
      const href = anchor.getAttribute('href');
      if (!href || href.startsWith('#')) return;
      let resolved: URL;
      try {
        resolved = new URL(href, window.location.href);
      } catch {
        return;
      }
      if (resolved.origin === window.location.origin) return;
      event.preventDefault();
      event.stopPropagation();
    },
    true,
  );
}
