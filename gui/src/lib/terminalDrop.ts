import { getCurrentWebview, type DragDropEvent } from '@tauri-apps/api/webview';
import type { PhysicalPosition } from '@tauri-apps/api/dpi';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import { typePlacedFiles, writeTextToPty } from './terminalIo';
import { logRejection } from './diagnosticLog';

/**
 * Dropping files onto a terminal pane types their paths into it.
 *
 * The clipboard half of this already worked — `pasteIntoPty` encodes a
 * clipboard image to a temp PNG and writes the path, which is how Claude
 * Code's screenshot workflow reaches a wrapped CLI. Drag-and-drop had no
 * handler at all, so a file dragged from Finder landed nowhere.
 *
 * Paths, not contents: every supported CLI reads an attachment by path, and
 * shells take a path as an argument. Nothing is submitted — the bytes stop at
 * the prompt, same as a paste, so a mis-drop is one Backspace away.
 *
 * Native drag-drop rather than DOM `drop`: the webview intercepts OS drags
 * before they reach the document, so a `dragover`/`drop` listener never fires
 * for a file dragged out of Finder. Tauri surfaces them as its own event
 * instead, which is also the only path that carries real filesystem paths —
 * a DOM `DataTransfer` would give an opaque `File` with no path at all.
 */

/**
 * A dropped path as bytes to type.
 *
 * Quoted only when it needs to be: the CLIs that read an attachment path take
 * it bare, and quoting every path would make the common case read wrong in
 * the pane. A path with a space, a quote, or a shell metacharacter gets
 * single-quoted — the one form no shell re-interprets — with embedded single
 * quotes spliced the POSIX way (`'\''`).
 */
export function quoteDroppedPath(path: string): string {
  if (/^[\w@%+=:,./-]+$/.test(path)) return path;
  return `'${path.replace(/'/g, `'\\''`)}'`;
}

/**
 * Control bytes a POSIX file name may legally carry but a PTY must never
 * receive raw. A name is typed at the prompt, so Ctrl-U/Ctrl-C erase the quote
 * the app just typed, ESC starts a sequence (ESC[201~ ends bracketed paste),
 * and CR/LF submit the line. The paste path already strips these
 * (`normalizePaste`); a dropped name reached the PTY unguarded. Such a name is
 * dropped rather than escaped — one carrying these bytes is not a path the user
 * can act on anyway.
 */
const CONTROL_BYTES = /[\x00-\x1f\x7f]/;

/**
 * The text one drop types: every path, space-separated, with a trailing space
 * so the next thing typed is a new word rather than glued to the last path.
 */
export function formatDroppedPaths(paths: readonly string[]): string {
  const usable = paths.filter((p) => p !== '' && !CONTROL_BYTES.test(p));
  if (usable.length === 0) return '';
  return `${usable.map(quoteDroppedPath).join(' ')} `;
}

/**
 * The tab under a drop, from the pane wrapper's `data-tab-id`.
 *
 * By hit-test rather than by focused tab: a drop is aimed, and the pane a user
 * drags onto is the one they mean even when another has focus. Returns `null`
 * outside any pane — dropping on the sidebar must do nothing, not type a path
 * into whatever happened to be focused.
 */
export function tabIdAtPoint(x: number, y: number): number | null {
  const element = document.elementFromPoint(x, y);
  const pane = element?.closest<HTMLElement>('[data-tab-id]');
  if (!pane) return null;
  const id = Number(pane.dataset.tabId);
  return Number.isFinite(id) ? id : null;
}

/**
 * Physical device pixels to CSS pixels.
 *
 * Tauri reports the cursor in physical pixels; `elementFromPoint` takes CSS
 * pixels. On a Retina display those differ by 2x, so skipping this lands
 * every drop in the top-left quadrant of the window.
 */
function toCssPoint(position: PhysicalPosition): { x: number; y: number } {
  const ratio = window.devicePixelRatio || 1;
  return { x: position.x / ratio, y: position.y / ratio };
}

/** Route one drag-drop event. Exported for the test, which has no webview. */
export function handleDragDropEvent(event: DragDropEvent): void {
  const ui = useUiStore.getState();
  if (event.type === 'leave') {
    ui.setDropTargetTab(null);
    return;
  }
  const { x, y } = toCssPoint(event.position);
  const tabId = tabIdAtPoint(x, y);
  if (event.type !== 'drop') {
    ui.setDropTargetTab(tabId);
    return;
  }
  ui.setDropTargetTab(null);
  if (tabId === null) return;
  const skipped = event.paths.filter((p) => p !== '' && CONTROL_BYTES.test(p));
  if (skipped.length > 0) {
    useUiStore.getState().pushInAppNotification({
      kind: 'error',
      title:
        skipped.length === 1
          ? 'A dropped file name was not typed'
          : 'Some dropped file names were not typed',
      body: 'A file name containing control characters cannot be typed into a terminal safely, so it was left out. Rename the file and drop it again.',
      session_id: 0,
      pane_id: null,
    });
  }
  const text = formatDroppedPaths(event.paths);
  if (text === '') return;
  // The dropped-on pane only, never the broadcast set: a drop is aimed at one
  // pane, unlike a keystroke, and fanning it out would attach the same file to
  // several conversations nobody asked to.
  if (!useDomainStore.getState().sessions.find((s) => s.id === tabId)?.remote_host) {
    writeTextToPty(tabId, text);
    return;
  }
  const usable = event.paths.filter((p) => p !== '' && !CONTROL_BYTES.test(p));
  void typePlacedFiles(tabId, usable, formatDroppedPaths);
}

/**
 * Subscribe to native drag-drop for this webview. Returns a disposer.
 *
 * Installed once at app level rather than per pane: the event is
 * webview-scoped, so N panes would mean N listeners each re-deciding which one
 * the drop belongs to.
 */
export function installFileDrop(): () => void {
  let unlisten: (() => void) | null = null;
  let disposed = false;
  try {
    // `getCurrentWebview` throws synchronously outside Tauri (tests, a plain
    // browser), and an unhandled throw here would take the whole App mount
    // with it. Same guard, same reason, as `currentWindowLabel`.
    getCurrentWebview()
      .onDragDropEvent(({ payload }) => handleDragDropEvent(payload))
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(logRejection('on_drag_drop_event'));
  } catch {
    // No webview: drops are simply not routed. Everything else still works.
  }
  return () => {
    disposed = true;
    unlisten?.();
    useUiStore.getState().setDropTargetTab(null);
  };
}
