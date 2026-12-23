import { beforeEach, describe, expect, it } from 'vitest';
import { installFakeSocket, latestSocket } from './fake-socket';
import { Transport, setTransportForTest, resetTransport } from './transport';
import { listen, once, emit } from './event';

describe('event', () => {
  beforeEach(() => {
    installFakeSocket();
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/');
    resetTransport();
  });

  it('delivers {event, id, payload} and unlistens', async () => {
    const t = new Transport('ws://127.0.0.1:1/ipc');
    setTransportForTest(t);
    t.open();
    const socket = latestSocket();
    socket.accept();
    const seen: unknown[] = [];
    const off = await listen<number>('session_status_changed', (e) => seen.push(e.payload));
    socket.deliver(JSON.stringify({ event: 'session_status_changed', payload: 7 }));
    off();
    socket.deliver(JSON.stringify({ event: 'session_status_changed', payload: 8 }));
    expect(seen).toEqual([7]);
  });

  it('gives each listener the envelope Tauri gives it', async () => {
    const t = new Transport('ws://127.0.0.1:1/ipc');
    setTransportForTest(t);
    t.open();
    const socket = latestSocket();
    socket.accept();
    const seen: unknown[] = [];
    await listen('pty_output', (e) => seen.push(e));
    socket.deliver(
      JSON.stringify({ event: 'pty_output', payload: { session_id: 1, data: 'aGk=' } }),
    );
    expect(seen).toEqual([
      { event: 'pty_output', id: expect.any(Number), payload: { session_id: 1, data: 'aGk=' } },
    ]);
  });

  it('once() unlistens after the first event even when it fires synchronously', async () => {
    const t = new Transport('ws://127.0.0.1:1/ipc');
    setTransportForTest(t);
    t.open();
    const socket = latestSocket();
    socket.accept();
    const seen: unknown[] = [];
    const pending = once<number>('session_status_changed', (e) => seen.push(e.payload));
    // Fires before the awaited listen() settles: the TDZ race would throw here.
    socket.deliver(JSON.stringify({ event: 'session_status_changed', payload: 1 }));
    const off = await pending;
    socket.deliver(JSON.stringify({ event: 'session_status_changed', payload: 2 }));
    expect(seen).toEqual([1]);
    await off();
  });

  it('emit() invokes host:emit with {event, payload}', async () => {
    const t = new Transport('ws://127.0.0.1:1/ipc');
    setTransportForTest(t);
    t.open();
    const socket = latestSocket();
    socket.accept();
    const sent = emit('menu-command', { id: 'new-session' });
    const frame = socket.sent.map((f) => JSON.parse(f)).find((f) => f.cmd === 'host:emit');
    expect(frame.args).toEqual({ event: 'menu-command', payload: { id: 'new-session' } });
    socket.deliver(JSON.stringify({ id: frame.id, ok: null }));
    await sent;
  });
});
