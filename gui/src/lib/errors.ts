/**
 * Every Tauri command rejects its IPC promise with this shape; pattern-match on `kind` and
 * pull typed fields out of `details` rather than substring-matching the message.
 *
 * `unknown` fallback is deliberate — Tauri can reject with a non-Shibaterm value (a plain
 * string from a plugin), so callers must ask `isShibatermError` first.
 */
export type ShibatermError =
  | { kind: 'tool_not_found'; details: { tool: string } }
  | { kind: 'database'; details: { message: string } }
  | { kind: 'io'; details: { path: string | null; message: string } }
  | { kind: 'pty'; details: { message: string } }
  | { kind: 'config'; details: { message: string } }
  | { kind: 'path_rejected'; details: { reason: string } }
  | { kind: 'backup_format'; details: { message: string } }
  | { kind: 'not_found'; details: { resource: string } }
  | { kind: 'invalid_resume_id'; details: { id: string; reason: string } }
  | { kind: 'terminal_limit_reached'; details: { live: number; limit: number } }
  | { kind: 'other'; details: { message: string } };

const KNOWN_KINDS = new Set([
  'tool_not_found',
  'database',
  'io',
  'pty',
  'config',
  'path_rejected',
  'backup_format',
  'not_found',
  'invalid_resume_id',
  'terminal_limit_reached',
  'other',
]);

/**
 * Narrow `unknown` to `ShibatermError`. Tauri's invoke rejects with whatever
 * the backend returned in `Err(_)` — a tagged object under the structured
 * taxonomy, but legacy sites still hand back plain strings. `false` for
 * non-Shibaterm shapes lets callers fall back to `String(e)`.
 */
export function isShibatermError(e: unknown): e is ShibatermError {
  if (typeof e !== 'object' || e === null) return false;
  const o = e as Record<string, unknown>;
  if (typeof o.kind !== 'string' || !KNOWN_KINDS.has(o.kind)) return false;
  // Per-variant field presence is the type's job; a missing/wrong details
  // object is the primary regression risk, so guard against it here.
  return typeof o.details === 'object' && o.details !== null;
}

/**
 * Render any error value as a user-facing string. Structured ShibatermErrors
 * get a variant-specific format ending in what to do about it — the raw
 * detail stays in the sentence too (callers besides toasts read it, and a
 * bug report needs it), but every *known* kind states a next step rather than
 * stopping at the technical fragment. `notifyError` logs the untranslated
 * error alongside this via `logDiagnostic`, so the sentence below is never
 * the only copy. `other` is deliberately left as the bare message: it is the
 * catch-all for a backend string this switch has no specific advice for, and
 * inventing a next step for an unknown condition would be a guess dressed up
 * as help.
 *
 * Kept out of `notifications.ts` so non-React call sites (e.g.
 * `toolErrors.ts`) can use it without the zustand store import.
 */
export function formatError(e: unknown): string {
  if (isShibatermError(e)) {
    switch (e.kind) {
      case 'tool_not_found':
        return `'${e.details.tool}' was not found on your PATH. Install it, or pick a different tool.`;
      case 'database':
        return `database error: ${e.details.message}. Try again — if it keeps happening, restart the app.`;
      case 'io':
        return e.details.path
          ? `io error at ${e.details.path}: ${e.details.message}. Check that the path exists and the app can read it.`
          : `io error: ${e.details.message}. Check that the path exists and the app has permission to use it.`;
      case 'pty':
        return `pty error: ${e.details.message}. Close the tab and start a new session.`;
      case 'config':
        return `config error: ${e.details.message}. Fix config.toml and save it — the app reloads automatically.`;
      case 'path_rejected':
        return `invalid path: ${e.details.reason}. Pick a different location.`;
      case 'backup_format':
        return `backup format error: ${e.details.message}. This file isn't a ShibaTerm backup, or it's from a version this build can't read.`;
      case 'not_found':
        return `${e.details.resource} not found. It may have been deleted or moved — try refreshing.`;
      case 'invalid_resume_id':
        return `invalid resume id: ${e.details.reason}. Edit the flag and try again.`;
      case 'terminal_limit_reached':
        return `terminal limit reached (${e.details.limit}) — close a tab before opening another`;
      case 'other':
        return e.details.message;
    }
  }
  if (typeof e === 'string') return e;
  if (e instanceof Error) return e.message;
  if (e && typeof e === 'object') {
    try {
      return JSON.stringify(e);
    } catch {
      return String(e);
    }
  }
  return String(e);
}
