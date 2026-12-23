import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeSocket, installFakeSocket, latestSocket } from './fake-socket';
import { MAX_IN_FLIGHT, Transport, resetWindowLabelForTest, windowLabel } from './transport';

describe('transport', () => {
  beforeEach(() => {
    installFakeSocket();
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/');
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('queues a request issued before the socket opens and flushes it on open', async () => {
    const t = new Transport('ws://127.0.0.1:1/ipc');
    t.open();
    const socket = latestSocket();
    const answer = t.request('status_snapshot', {});
    expect(socket.sent).toHaveLength(0);
    socket.accept();
    // Only the queued request goes out (host:ready is an event now, not a call).
    const sent = socket.sent.map((f) => JSON.parse(f));
    expect(sent.map((f) => f.cmd)).toEqual(['status_snapshot']);
    const queued = sent.find((f) => f.cmd === 'status_snapshot');
    socket.deliver(JSON.stringify({ id: queued.id, ok: { ok: true } }));
    await expect(answer).resolves.toEqual({ ok: true });
  });

  it('matches replies to requests by id, out of order', async () => {
    const t = new Transport('ws://127.0.0.1:1/ipc');
    t.open();
    const socket = latestSocket();
    socket.accept();
    const first = t.request('a', {});
    const second = t.request('b', {});
    const ids = socket.sent.map((f) => JSON.parse(f));
    const a = ids.find((f) => f.cmd === 'a').id;
    const b = ids.find((f) => f.cmd === 'b').id;
    socket.deliver(JSON.stringify({ id: b, ok: 'second' }));
    socket.deliver(JSON.stringify({ id: a, ok: 'first' }));
    await expect(first).resolves.toBe('first');
    await expect(second).resolves.toBe('second');
  });

  it('PTY writes do not use up the request slots', async () => {
    const t = new Transport('ws://127.0.0.1:1/ipc');
    t.open();
    const socket = latestSocket();
    socket.accept();
    for (let i = 0; i < MAX_IN_FLIGHT; i++) void t.writePty(1, new Uint8Array([97]));
    const answer = t.request('a', {});
    const id = JSON.parse(socket.sent[socket.sent.length - 1]).id;
    socket.deliver(JSON.stringify({ id, ok: 1 }));
    await expect(answer).resolves.toBe(1);
  });

  it('passes a rejection value through untouched', async () => {
    const t = new Transport('ws://127.0.0.1:1/ipc');
    t.open();
    const socket = latestSocket();
    socket.accept();
    const answer = t.request('save_sidebar_width', {});
    const id = socket.sent.map((f) => JSON.parse(f)).find((f) => f.cmd === 'save_sidebar_width').id;
    socket.deliver(JSON.stringify({ id, err: { Internal: 'disk full' } }));
    await expect(answer).rejects.toEqual({ Internal: 'disk full' });
  });

  it('rejects a string rejection as that string', async () => {
    const t = new Transport('ws://127.0.0.1:1/ipc');
    t.open();
    const socket = latestSocket();
    socket.accept();
    const answer = t.request('open_session', {});
    const id = socket.sent.map((f) => JSON.parse(f)).find((f) => f.cmd === 'open_session').id;
    socket.deliver(JSON.stringify({ id, err: 'no such session' }));
    await expect(answer).rejects.toBe('no such session');
  });

  it('fans an event out to every handler and stops after unlisten', () => {
    const t = new Transport('ws://127.0.0.1:1/ipc');
    t.open();
    const socket = latestSocket();
    socket.accept();
    const seen: unknown[] = [];
    const offA = t.on('agent_event', (p) => seen.push(['a', p]));
    t.on('agent_event', (p) => seen.push(['b', p]));
    socket.deliver(JSON.stringify({ event: 'agent_event', payload: 1 }));
    offA();
    socket.deliver(JSON.stringify({ event: 'agent_event', payload: 2 }));
    expect(seen).toEqual([
      ['a', 1],
      ['b', 1],
      ['b', 2],
    ]);
  });

  it('delivers a binary channel frame to the registered channel handler', () => {
    const t = new Transport('ws://127.0.0.1:1/ipc');
    t.open();
    const socket = latestSocket();
    socket.accept();
    const seen: ArrayBuffer[] = [];
    t.registerChannel(7, (payload) => seen.push(payload));
    const frame = new Uint8Array(9);
    frame[0] = 1;
    new DataView(frame.buffer).setUint32(1, 7, true);
    frame.set([104, 105, 10, 42], 5);
    socket.deliver(frame);
    expect(seen).toHaveLength(1);
    expect([...new Uint8Array(seen[0])]).toEqual([104, 105, 10, 42]);
  });

  it('ignores a binary frame with the wrong tag, too short, or an unknown channel', () => {
    const t = new Transport('ws://127.0.0.1:1/ipc');
    t.open();
    const socket = latestSocket();
    socket.accept();
    const seen: unknown[] = [];
    t.on('pty_output', (p) => seen.push(p));
    t.registerChannel(7, () => seen.push('channel'));
    socket.deliver(new Uint8Array([2, 7, 0, 0, 0, 1]));
    socket.deliver(new Uint8Array([1, 2, 3]));
    const unknown = new Uint8Array(6);
    unknown[0] = 1;
    new DataView(unknown.buffer).setUint32(1, 99, true);
    unknown[5] = 1;
    socket.deliver(unknown);
    expect(seen).toEqual([]);
  });

  it('stops delivering to a channel after unregister', () => {
    const t = new Transport('ws://127.0.0.1:1/ipc');
    t.open();
    const socket = latestSocket();
    socket.accept();
    const seen: unknown[] = [];
    const off = t.registerChannel(7, () => seen.push('hit'));
    const frame = new Uint8Array(5);
    frame[0] = 1;
    new DataView(frame.buffer).setUint32(1, 7, true);
    socket.deliver(frame);
    off();
    socket.deliver(frame);
    expect(seen).toEqual(['hit']);
  });

  it('answers the 64th in-flight request with too many requests in flight', async () => {
    const t = new Transport('ws://127.0.0.1:1/ipc');
    t.open();
    const socket = latestSocket();
    socket.accept();
    // 64 app requests fill the cap (host:ready no longer spends a slot).
    const pending: Array<Promise<unknown>> = [];
    for (let i = 0; i < 64; i++) pending.push(t.request(`cmd_${i}`, {}));
    await expect(t.request('one_too_many', {})).rejects.toBe('too many requests in flight');
    // Answer one, and the next request fits again.
    const firstId = JSON.parse(socket.sent.find((f) => JSON.parse(f).cmd === 'cmd_0') ?? '{}').id;
    socket.deliver(JSON.stringify({ id: firstId, ok: null }));
    await pending[0];
    const fits = t.request('fits_now', {});
    const fitsId = socket.sent.map((f) => JSON.parse(f)).find((f) => f.cmd === 'fits_now').id;
    socket.deliver(JSON.stringify({ id: fitsId, ok: 'in' }));
    await expect(fits).resolves.toBe('in');
    // Dropping the socket rejects every still-pending request.
    socket.drop();
    await Promise.allSettled(pending);
  });

  it('rejects in-flight requests when the socket is lost, then reconnects', async () => {
    vi.useFakeTimers();
    const t = new Transport('ws://127.0.0.1:1/ipc');
    t.open();
    const socket = latestSocket();
    socket.accept();
    const answer = t.request('list_projects', {});
    socket.drop();
    await expect(answer).rejects.toBe('connection to the shibaterm host was lost');
    expect(FakeSocket.instances).toHaveLength(1);
    vi.advanceTimersByTime(250);
    expect(FakeSocket.instances).toHaveLength(2);
  });

  it('backs off doubling to 5 s', () => {
    vi.useFakeTimers();
    const t = new Transport('ws://127.0.0.1:1/ipc');
    t.open();
    for (const delay of [250, 500, 1000, 2000, 4000, 5000, 5000]) {
      latestSocket().drop();
      const before = FakeSocket.instances.length;
      vi.advanceTimersByTime(delay - 1);
      expect(FakeSocket.instances).toHaveLength(before);
      vi.advanceTimersByTime(1);
      expect(FakeSocket.instances).toHaveLength(before + 1);
    }
  });

  it('captures token and label from the fragment and strips it', () => {
    window.history.replaceState(null, '', '/#token=abc123&label=shiba-2');
    window.sessionStorage.clear();
    const t = new Transport();
    t.open();
    const socket = latestSocket();
    expect(socket.url).toContain('token=abc123');
    expect(socket.url).toContain('label=shiba-2');
    expect(window.location.hash).toBe('');
    expect(window.sessionStorage.getItem('shibaterm.token')).toBe('abc123');
  });

  it('posts a raw invoke to /invoke/<cmd> with the token header and resolves the {ok} envelope', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => '{"ok":null}',
    }));
    vi.stubGlobal('fetch', fetchMock);
    try {
      const t = new Transport('ws://127.0.0.1:1/ipc', 'http://127.0.0.1:9/invoke/write_pty');
      t.open();
      latestSocket().accept();
      window.sessionStorage.setItem('shibaterm.token', 'tok42');
      const value = await t.requestRaw('write_pty', new Uint8Array([104, 105]), {
        'x-session-id': '3',
      });
      expect(value).toBeNull();
      const [target, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      expect(target).toBe('http://127.0.0.1:9/invoke/write_pty');
      expect(init.method).toBe('POST');
      expect([...new Uint8Array(init.body as ArrayBuffer)]).toEqual([104, 105]);
      const headers = new Headers(init.headers);
      expect(headers.get('x-session-id')).toBe('3');
      expect(headers.get('x-shiba-token')).toBe('tok42');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('rejects a raw invoke from the {err} envelope verbatim', async () => {
    const rejection = { kind: 'other', details: { message: 'no such session' }};
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ err: rejection }),
    }));
    vi.stubGlobal('fetch', fetchMock);
    try {
      const t = new Transport('ws://127.0.0.1:1/ipc', 'http://127.0.0.1:9/invoke/write_pty');
      t.open();
      latestSocket().accept();
      await expect(t.requestRaw('write_pty', new Uint8Array([1]), {})).rejects.toEqual(rejection);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('falls back to the pre-envelope shape for a body with neither ok nor err', async () => {
    const rejection = { kind: 'other', details: { message: 'no such session' }};
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify(rejection),
    }));
    vi.stubGlobal('fetch', fetchMock);
    try {
      const t = new Transport('ws://127.0.0.1:1/ipc', 'http://127.0.0.1:9/invoke/write_pty');
      t.open();
      latestSocket().accept();
      await expect(t.requestRaw('write_pty', new Uint8Array([1]), {})).rejects.toEqual(rejection);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('restores the window label from sessionStorage when the fragment is gone', () => {
    window.history.replaceState(null, '', '/#token=abc123&label=shiba-4');
    window.sessionStorage.clear();
    const first = new Transport();
    first.open();
    expect(window.sessionStorage.getItem('shibaterm.label')).toBe('shiba-4');
    // Reload: fragment stripped, storage kept (same sessionStorage).
    window.history.replaceState(null, '', '/');
    resetWindowLabelForTest();
    const second = new Transport();
    second.open();
    expect(latestSocket().url).toContain('label=shiba-4');
    expect(windowLabel()).toBe('shiba-4');
  });

  it('drops queued frames on loss instead of executing them late on reconnect', async () => {
    vi.useFakeTimers();
    const t = new Transport('ws://127.0.0.1:1/ipc');
    t.open();
    const socket = latestSocket();
    // Still CONNECTING: this request queues.
    const answer = t.request('list_projects', {});
    socket.drop();
    await expect(answer).rejects.toBe('connection to the shibaterm host was lost');
    vi.advanceTimersByTime(250);
    const revived = latestSocket();
    revived.accept();
    expect(revived.sent).toEqual([]);
  });

  it('close() rejects pending requests and clears the queue', async () => {
    const t = new Transport('ws://127.0.0.1:1/ipc');
    t.open();
    const socket = latestSocket();
    const queued = t.request('before_open', {});
    const queuedRejection = expect(queued).rejects.toBe('connection to the shibaterm host was lost');
    t.close();
    await queuedRejection;
    socket.accept();
    expect(socket.sent).toEqual([]);
  });

  it('fans an event out past a throwing listener', () => {
    const t = new Transport('ws://127.0.0.1:1/ipc');
    t.open();
    const socket = latestSocket();
    socket.accept();
    const seen: unknown[] = [];
    t.on('boom_event', () => {
      throw new Error('listener exploded');
    });
    t.on('boom_event', (p) => seen.push(p));
    socket.deliver(JSON.stringify({ event: 'boom_event', payload: 9 }));
    expect(seen).toEqual([9]);
  });
});
