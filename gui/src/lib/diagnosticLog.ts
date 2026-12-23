import { invoke } from '@tauri-apps/api/core';

/**
 * Record a diagnostic event in the per-launch session log. A release build runs inside
 * WKWebView with no reachable devtools, so `console.error` is indistinguishable from silence.
 *
 * Destination for failures the user can do nothing about, or that repeat on
 * a timer (a banner per occurrence would bury the notification queue).
 * Anything actionable goes through `notifyError` instead, which also lands here.
 *
 * `eslint no-console` keeps a second, invisible path from reappearing.
 */
export function logDiagnostic(event: string, extra: Record<string, unknown> = {}): void {
  const payload = JSON.stringify({
    event,
    uptimeMs: Math.round(performance.now()),
    ...extra,
  });
  invoke('log_diagnostic', { payload }).catch((err) =>
    // If even the IPC fails, the dev console is the only fallback left.
    // eslint-disable-next-line no-console
    console.error('[shibaterm] log_diagnostic failed', payload, err),
  );
}

/**
 * Render an unknown throw value for the log. `JSON.stringify(new Error())`
 * is `{}` — Error's fields are non-enumerable — so a rejection routed
 * through `logDiagnostic` would otherwise record only that something
 * failed. Stack is kept when present: this log is read after the fact with
 * no way to reproduce.
 */
export function describeError(err: unknown): string {
  if (err instanceof Error) return err.stack ?? `${err.name}: ${err.message}`;
  return String(err);
}

/**
 * A `.catch` handler that records the rejection and swallows it.
 *
 * `promise.catch(logRejection('save_tab_order'))` replaces
 * `promise.catch(console.error)`, which a shipped build discards entirely.
 * `event` names the operation — the log line reads `save_tab_order_failed`.
 */
export function logRejection(event: string, extra: Record<string, unknown> = {}) {
  return (err: unknown): void => {
    logDiagnostic(`${event}_failed`, { ...extra, error: describeError(err) });
  };
}
