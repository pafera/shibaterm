import { beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeSocket, latestSocket } from './fake-socket';
import { Transport, resetTransport, setTransportForTest, setWindowLabelForTest } from './transport';
import { Channel, invoke, substituteChannels } from './core';
import { getCurrentWindow } from './window';
import { getVersion } from './app';
import { homeDir } from './path';
import { openUrl } from './opener';
import { imageFromRgba, readImage } from './clipboard';

describe('core', () => {
  beforeEach(() => {
    installFakeSocket();
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/');
    resetTransport();
    setWindowLabelForTest('');
  });

  function openTransport(): ReturnType<typeof latestSocket> {
    const t = new Transport('ws://127.0.0.1:1/ipc', 'http://127.0.0.1:9/invoke/write_pty');
    setTransportForTest(t);
    t.open();
    const socket = latestSocket();
    socket.accept();
    return socket;
  }

  function frameFor(socket: ReturnType<typeof latestSocket>, cmd: string): { id: number; args: Record<string, unknown> } {
    const frame = socket.sent.map((f) => JSON.parse(f)).find((f) => f.cmd === cmd);
    if (!frame) throw new Error(`no frame for ${cmd}`);
    return frame as { id: number; args: Record<string, unknown> };
  }

  it('substitutes Channel args (top level and nested) with __channel_id markers', () => {
    const sink = new Channel<ArrayBuffer>();
    const other = new Channel<ArrayBuffer>();
    expect(sink.id).toBeGreaterThanOrEqual(1);
    expect(other.id).toBe(sink.id + 1);
    expect(substituteChannels({ tabIds: [1], sink })).toEqual({
      tabIds: [1],
      sink: { __channel_id: sink.id },
    });
    expect(substituteChannels({ nested: { sink: other } })).toEqual({
      nested: { sink: { __channel_id: other.id } },
    });
    expect(substituteChannels({ sinks: [sink, { again: other }] })).toEqual({
      sinks: [{ __channel_id: sink.id }, { again: { __channel_id: other.id } }],
    });
  });

  it('substitutes Channels nested inside arrays', () => {
    const sink = new Channel<ArrayBuffer>();
    expect(substituteChannels({ list: [[sink]] })).toEqual({
      list: [[{ __channel_id: sink.id }]],
    });
  });

  it('invoke() throws TypeError for a non-plain, non-raw, non-array args', () => {
    openTransport();
    expect(() => invoke('get_config', new Date() as unknown as Record<string, unknown>)).toThrow(TypeError);
    expect(() => invoke('get_config', 'nope' as unknown as Record<string, unknown>)).toThrow(TypeError);
  });

  it('delivers a binary frame to the Channel onmessage callback', async () => {
    const socket = openTransport();
    const sink = new Channel<ArrayBuffer>();
    const seen: ArrayBuffer[] = [];
    sink.onmessage = (buffer) => seen.push(buffer);
    const call = invoke('set_pty_subscriptions', { tabIds: [1], sink });
    const frame = frameFor(socket, 'set_pty_subscriptions');
    expect(frame.args).toEqual({ tabIds: [1], sink: { __channel_id: sink.id } });
    socket.deliver(JSON.stringify({ id: frame.id, ok: null }));
    await call;
    const payload = new Uint8Array([42, 0, 0, 0, 0, 0, 0, 0, 104, 105]);
    const wire = new Uint8Array(5 + payload.length);
    wire[0] = 1;
    new DataView(wire.buffer).setUint32(1, sink.id, true);
    wire.set(payload, 5);
    socket.deliver(wire);
    expect(seen).toHaveLength(1);
    expect([...new Uint8Array(seen[0])]).toEqual([...payload]);
  });

  it('sends write_pty as one tagged binary frame on the socket', async () => {
    const socket = openTransport();
    const done = invoke('write_pty', new Uint8Array([104, 105]), {
      headers: { 'x-session-id': '-9' },
    });
    const frame = socket.sent.slice(-1)[0] as unknown as Uint8Array;
    const view = new DataView(frame.buffer);
    expect(frame[0]).toBe(2);
    expect(view.getBigInt64(9, true)).toBe(-9n);
    expect([...frame.slice(17)]).toEqual([104, 105]);
    socket.deliver(JSON.stringify({ id: Number(view.getBigUint64(1, true)), ok: null }));
    await expect(done).resolves.toBeNull();
  });

  it('routes any other Uint8Array invoke to the raw HTTP route', async () => {
    openTransport();
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, text: async () => '{"ok":"/p"}' }));
    vi.stubGlobal('fetch', fetchMock);
    try {
      await invoke('save_clipboard_image', new Uint8Array([1]), {
        headers: { 'x-image-format': 'png' },
      });
      const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      expect(new Headers(init.headers).get('x-image-format')).toBe('png');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('getCurrentWindow().label is the captured label and setTitle invokes host:window_set_title', async () => {
    const socket = openTransport();
    setWindowLabelForTest('shiba-3');
    const win = getCurrentWindow();
    expect(win.label).toBe('shiba-3');
    const title = win.setTitle('proj (~)');
    const frame = frameFor(socket, 'host:window_set_title');
    expect(frame.args).toEqual({ label: 'shiba-3', title: 'proj (~)' });
    socket.deliver(JSON.stringify({ id: frame.id, ok: null }));
    await title;
  });

  it('defaults the window label to main with no captured label', () => {
    openTransport();
    expect(getCurrentWindow().label).toBe('main');
  });

  it('getVersion and homeDir invoke their host commands', async () => {
    const socket = openTransport();
    const version = getVersion();
    const dir = homeDir();
    const versionFrame = frameFor(socket, 'host:app_version');
    const dirFrame = frameFor(socket, 'host:path_home_dir');
    socket.deliver(JSON.stringify({ id: versionFrame.id, ok: '0.2.8' }));
    socket.deliver(JSON.stringify({ id: dirFrame.id, ok: '/Users/sam' }));
    await expect(version).resolves.toBe('0.2.8');
    await expect(dir).resolves.toBe('/Users/sam');
  });

  it('openUrl invokes plugin:opener|open_url with the bare url', async () => {
    const socket = openTransport();
    const opened = openUrl('https://example.com/x');
    const frame = frameFor(socket, 'plugin:opener|open_url');
    expect(frame.args).toEqual({ url: 'https://example.com/x' });
    socket.deliver(JSON.stringify({ id: frame.id, ok: null }));
    await opened;
  });

  it('imageFromRgba matches the terminalIo consumer shape: rgba(), size(), close()', async () => {
    const img = imageFromRgba(new Uint8Array([255, 0, 0, 255]), 1, 1);
    const [rgba, size] = await Promise.all([img.rgba(), img.size()]);
    expect([...rgba]).toEqual([255, 0, 0, 255]);
    expect(size).toEqual({ width: 1, height: 1 });
    await expect(img.close()).resolves.toBeUndefined();
  });

  it('openUrl accepts a URL instance and forwards openWith as {url, with}', async () => {
    const socket = openTransport();
    const opened = openUrl(new URL('https://example.com/y'), 'Safari');
    const frame = frameFor(socket, 'plugin:opener|open_url');
    expect(frame.args).toEqual({ url: 'https://example.com/y', with: 'Safari' });
    socket.deliver(JSON.stringify({ id: frame.id, ok: null }));
    await opened;
  });

  it('readImage rejects when the clipboard carries no image', async () => {
    const socket = openTransport();
    Object.defineProperty(window.navigator, 'clipboard', {
      configurable: true,
      value: {
        read: async () => [{ types: ['text/plain'], getType: async () => new Blob(['x']) }],
      },
    });
    const reading = readImage();
    // readImage awaits `clipboard.read()` before the host invoke lands.
    await new Promise((r) => setTimeout(r, 0));
    const frame = frameFor(socket, 'plugin:clipboard-manager|read_image');
    socket.deliver(
      JSON.stringify({ id: frame.id, err: 'Command plugin:clipboard-manager|read_image not found' }),
    );
    await expect(reading).rejects.toThrow('no image on the clipboard');
  });

  it('readImage falls back to the host arm and still throws no image when it answers not-found', async () => {
    const socket = openTransport();
    Object.defineProperty(window.navigator, 'clipboard', {
      configurable: true,
      value: undefined,
    });
    const reading = readImage();
    const frame = frameFor(socket, 'plugin:clipboard-manager|read_image');
    socket.deliver(
      JSON.stringify({ id: frame.id, err: 'Command plugin:clipboard-manager|read_image not found' }),
    );
    await expect(reading).rejects.toThrow('no image on the clipboard');
  });
});
