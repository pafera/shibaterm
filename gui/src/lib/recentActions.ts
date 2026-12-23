import { SHORTCUT_ACTIONS } from './keybindings';
import type { ShortcutActionId } from './keybindings';

/** Rows the Actions menu shows under "Recently used". */
export const RECENT_ACTIONS_LIMIT = 5;

const STORAGE_KEY = 'shibaterm.actions.recent';

/**
 * Most-recently-dispatched actions, newest first.
 *
 * `localStorage`, not config: this changes on every chord the user presses,
 * and `save_*` is a read-parse-serialize-write of the whole TOML file. It is
 * also per-machine usage data, not a setting — it must not travel through a
 * settings export. Pinned rows do, and live in `[actions]`.
 *
 * Reading `localStorage` can throw in a privacy-restricted webview, so every
 * access is guarded and a failure degrades to "no history".
 */
export function readRecentActions(): ShortcutActionId[] {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return [];
  }
  if (raw === null) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return sanitizeActionIds(parsed).slice(0, RECENT_ACTIONS_LIMIT);
}

/** `ids` with unknown and duplicate entries dropped, order preserved. */
export function sanitizeActionIds(ids: readonly unknown[]): ShortcutActionId[] {
  const known = new Set<string>(SHORTCUT_ACTIONS.map((a) => a.id));
  const seen = new Set<string>();
  const out: ShortcutActionId[] = [];
  for (const id of ids) {
    if (typeof id !== 'string' || !known.has(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id as ShortcutActionId);
  }
  return out;
}

/** `previous` with `id` moved to the front, capped at `RECENT_ACTIONS_LIMIT`. */
export function withRecentAction(
  previous: readonly ShortcutActionId[],
  id: ShortcutActionId,
): ShortcutActionId[] {
  return [id, ...previous.filter((other) => other !== id)].slice(0, RECENT_ACTIONS_LIMIT);
}

export function writeRecentActions(ids: readonly ShortcutActionId[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // A session without persistence still gets the in-memory list.
  }
}
