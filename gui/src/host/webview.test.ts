import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeSocket, latestSocket } from './fake-socket';
import { Transport, resetTransport, resetWindowLabelForTest, setTransportForTest, setWindowLabelForTest } from './transport';
import { getCurrentWebview, setNativeHost, type DragDropEvent } from './webview';

// jsdom has no DragEvent and no DataTransfer, so a drop is a plain Event that
// carries the files the browser would have put on it.
function drop(files: File[]): Event {
  const event = new Event('drop');
  Object.defineProperty(event, 'dataTransfer', { value: { files } });
  return event;
}

/** Let the host:ready reply's promise chain settle before the drop is made. */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe('webview drag-drop', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let off: (() => void) | null = null;

  beforeEach(() => {
    installFakeSocket();
    setNativeHost(false);
    resetWindowLabelForTest();
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/');
    fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ path: '/tmp/upload/one.png' }),
    }));
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    off?.();
    off = null;
    resetTransport();
    vi.unstubAllGlobals();
  });

  /**
   * Open a transport and listen for drops. Native-host presence is
   * module state the `host:ready` event sets in prod;
   * `setNativeHost` is the same setter the event listener calls.
   */
  async function listening(
    native: boolean,
  ): Promise<{
    socket: ReturnType<typeof latestSocket>;
    drops: DragDropEvent[];
  }> {
    const t = new Transport('ws://127.0.0.1:1/ipc');
    setTransportForTest(t);
    t.open();
    const socket = latestSocket();
    socket.accept();
    const drops: DragDropEvent[] = [];
    off = await getCurrentWebview().onDragDropEvent((e) => drops.push(e.payload));
    setNativeHost(native);
    await settle();
    return { socket, drops };
  }

  it('waits for the helper paths when a native window is in front (host:ready event)', async () => {
    const { socket, drops } = await listening(true);
    setWindowLabelForTest('main');
    window.dispatchEvent(drop([new File(['x'], 'one.png', { type: 'image/png' })]));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(drops).toEqual([]);
    socket.deliver(
      JSON.stringify({
        event: 'host:drag-drop',
        payload: {
          type: 'drop',
          paths: ['/real/one.png'],
          position: { x: 3, y: 4 },
          window: 'main',
        },
      }),
    );
    expect(drops).toEqual([{ type: 'drop', paths: ['/real/one.png'], position: { x: 3, y: 4 } }]);
  });

  it('delivers an empty-path drop and uploads nothing when no native window is in front', async () => {
    const { drops } = await listening(false);
    window.dispatchEvent(drop([new File(['x'], 'one.png', { type: 'image/png' })]));
    // No /upload endpoint in shibaterm: the fetch is never made.
    expect(fetchMock).not.toHaveBeenCalled();
    // A plain jsdom Event has no clientX/clientY (a real DragEvent does);
    // the position is whatever the event carried.
    expect(drops).toEqual([
      { type: 'drop', paths: [], position: { x: undefined, y: undefined } },
    ]);
  });
});
