// `@tauri-apps/plugin-notification` over the Web Notification API when
// the page has it (the native helper's webview does too), else a host
// request. The front end uses only `isPermissionGranted` and
// `requestPermission` (`lib/notifications.ts`).
//
// The exported `Permission` type keeps Tauri's union (`'granted' | 'denied' | 'prompt'`), and
// both paths below normalize a web `'default'` to Tauri's `'prompt'` at this boundary —
// callers never see `'default'`. `NotificationPermission` from the real plugin's types is the
// DOM union (`'default' | 'denied' | 'granted'`), which is what `lib/notifications.ts`
// compiles against under `tsc` (it resolves the real packages; the alias is build-time only),
// so a runtime `'prompt'` reaches `lib` untyped by that union — its settings UI renders any
// non-granted/non-denied value via the `?? 'Not granted'` fallback.
import { invoke, type PluginListener } from './core';

export type Permission = 'granted' | 'denied' | 'prompt';

export interface Options {
  title: string;
  body?: string;
  extra?: Record<string, unknown>;
}

export interface Action {
  extra?: Record<string, unknown>;
}

type ActionHandler = (action: Action) => void;

const actionHandlers = new Set<ActionHandler>();

function hasWebNotifications(): boolean {
  return typeof window !== 'undefined' && typeof window.Notification !== 'undefined';
}

export async function isPermissionGranted(): Promise<boolean> {
  if (hasWebNotifications()) return window.Notification.permission === 'granted';
  return invoke<boolean>('plugin:notification|is_permission_granted', {});
}

export async function requestPermission(): Promise<Permission> {
  if (hasWebNotifications()) {
    const result = (await window.Notification.requestPermission()) as string;
    return result === 'default' ? 'prompt' : (result as Permission);
  }
  const host = await invoke<string>('plugin:notification|request_permission', {});
  return host === 'default' ? 'prompt' : (host as Permission);
}

export async function sendNotification(options: Options | string): Promise<void> {
  const { title, body, extra } =
    typeof options === 'string' ? { title: options, body: undefined, extra: undefined } : options;
  if (!hasWebNotifications()) {
    // No host arm exists for `notify` (the server table has none) and no
    // prod caller reaches this: a notification cannot be raised from a
    // page without the web API, so this is a deliberate no-op rather
    // than an invoke the server answers not-found.
    void title;
    void body;
    void extra;
    return;
  }
  const notification = new window.Notification(title, { body });
  notification.onclick = () => {
    window.focus();
    for (const handler of [...actionHandlers]) handler({ extra });
  };
}

/** Subscribe to a notification click; resolves with a revocable listener. */
export async function onAction(handler: ActionHandler): Promise<PluginListener> {
  actionHandlers.add(handler);
  return {
    async unregister() {
      actionHandlers.delete(handler);
    },
  };
}

export async function onNotificationReceived(handler: ActionHandler): Promise<PluginListener> {
  return onAction(handler);
}

/** Test seam: drop every registered action handler. */
export function resetActionHandlers(): void {
  actionHandlers.clear();
}
