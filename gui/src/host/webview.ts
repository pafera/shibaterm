// A native window delivers a drop as filesystem paths. There is no upload
// endpoint in shibaterm, so the drop either waits for the host's
// `host:drag-drop` event (the native helper in front) or — the DOM
// dragenter/dragover/dragleave tracker still runs so `enter`/`over`/
// `leave` highlight — never synthesises a path the host does not know.
// Whether a native window is in front is learned from the server's
// `host:ready` event (see `transport.ts`), not an invoke. Browser-dev
// mode (vite in a plain browser, where no helper exists) is out of
// scope: drops simply do not deliver paths there.
import { listen, type UnlistenFn } from './event';
import { windowLabel } from './transport';

export interface DragDropPosition {
  x: number;
  y: number;
}

export type DragDropEvent =
  | { type: 'enter'; paths: string[]; position: DragDropPosition }
  | { type: 'over'; position: DragDropPosition }
  | { type: 'drop'; paths: string[]; position: DragDropPosition }
  | { type: 'leave' };

export interface DragDropEventEnvelope {
  payload: DragDropEvent;
}

export type DragDropHandler = (event: DragDropEventEnvelope) => void;

export interface Webview {
  onDragDropEvent(handler: DragDropHandler): Promise<UnlistenFn>;
}

/** Whether a native helper window is hosting us; set from the `host:ready` reply. */
let nativeHost = false;

export function setNativeHost(native: boolean): void {
  nativeHost = native;
}

export function getCurrentWebview(): Webview {
  return {
    async onDragDropEvent(handler: DragDropHandler): Promise<UnlistenFn> {
      const position = (event: DragEvent) => ({ x: event.clientX, y: event.clientY });
      const enter = (event: DragEvent) => {
        event.preventDefault();
        // The DOM tracker only highlights in browser mode.
        if (nativeHost) return;
        handler({ payload: { type: 'enter', paths: [], position: position(event) } });
      };
      const over = (event: DragEvent) => {
        event.preventDefault();
        if (nativeHost) return;
        handler({ payload: { type: 'over', position: position(event) } });
      };
      const leave = () => {
        if (nativeHost) return;
        handler({ payload: { type: 'leave' } });
      };
      const drop = (event: DragEvent) => {
        event.preventDefault();
        // No upload endpoint: with no native helper in front we cannot know a dropped File's
        // path, so nothing is delivered. With the helper in front its `host:drag-drop` event
        // below carries the real paths.
        if (!nativeHost) {
          handler({ payload: { type: 'drop', paths: [], position: position(event) } });
        }
      };
      window.addEventListener('dragenter', enter);
      window.addEventListener('dragover', over);
      window.addEventListener('dragleave', leave);
      window.addEventListener('drop', drop);
      const offNative = await listen<{
        type?: string;
        paths?: string[];
        position?: { x?: number; y?: number };
        window?: string;
      }>('host:drag-drop', (e) => {
        // The host producer sends {type,paths,position,window} (helper.shiba drag_payload);
        // read that shape, not a flat {paths,x,y}. A drop on another window must not be typed
        // here just because the host broadcasts.
        const p = e.payload;
        if (p.window !== undefined && p.window !== windowLabel()) {
          return;
        }
        const pos = { x: p.position?.x ?? 0, y: p.position?.y ?? 0 };
        if (p.type === 'leave') {
          handler({ payload: { type: 'leave' } });
        } else if (p.type === 'enter') {
          handler({ payload: { type: 'enter', paths: p.paths ?? [], position: pos } });
        } else if (p.type === 'over') {
          handler({ payload: { type: 'over', position: pos } });
        } else if (p.type === 'drop') {
          handler({ payload: { type: 'drop', paths: p.paths ?? [], position: pos } });
        }
      });
      return () => {
        window.removeEventListener('dragenter', enter);
        window.removeEventListener('dragover', over);
        window.removeEventListener('dragleave', leave);
        window.removeEventListener('drop', drop);
        offNative();
      };
    },
  };
}
