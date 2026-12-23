import { getCurrentWindow } from '@tauri-apps/api/window';

/**
 * Which window this renderer is running in. Windows are not peers: `main` owns the persisted
 * layout, secondary windows are satellites. Code reading or writing the saved tab order must
 * check which one it's in, or two windows race on one `tab_position` list.
 */

/** The label Tauri gives the window declared in `tauri.conf.json`. */
export const MAIN_WINDOW_LABEL = 'main';

/**
 * Label of this renderer's window, or `main` when it can't be read (outside
 * Tauri `getCurrentWindow` throws; a test stand-in may lack `label`).
 * Defaults to "only window" — defaulting to secondary would silently disable
 * tab restore for every dev-server session and test.
 */
export function currentWindowLabel(): string {
  try {
    return getCurrentWindow()?.label ?? MAIN_WINDOW_LABEL;
  } catch {
    return MAIN_WINDOW_LABEL;
  }
}

/**
 * Does this window own the persisted session layout?
 *
 * True for `main` only. Callers use it to gate startup tab restore and
 * `save_tab_order`.
 */
export function isMainWindow(): boolean {
  return currentWindowLabel() === MAIN_WINDOW_LABEL;
}

/**
 * The session a secondary window was opened for, or `null`. Carried in the
 * URL, not a follow-up event: the window exists before a listener attaches,
 * and `WebviewWindowBuilder` gives no "ready" signal to wait on.
 *
 * A non-numeric or non-positive value returns `null` rather than an unreachable error path
 * downstream.
 */
export function requestedSessionId(search: string = window.location.search): number | null {
  const raw = new URLSearchParams(search).get('session');
  if (raw === null) return null;
  const id = Number.parseInt(raw, 10);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}
