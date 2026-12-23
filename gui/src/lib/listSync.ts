/**
 * Write-only-on-change list reconciliation for the domain store. Assigning a fresh backend
 * scan wholesale gives every row a new identity even when nothing changed, which under immer
 * re-runs every `useMemo` keyed on it (`Sidebar` alone has five). `syncListInPlace` writes an
 * element only when it differs, so a no-op scan leaves the store root untouched and zustand
 * skips the notification.
 */

/**
 * Shallow field-by-field equality, generic over the object's own keys rather
 * than a hand-written field list — a missing field would silently suppress a
 * real update. Every backend row field is a primitive or null, so shallow is
 * also exact.
 */
export function shallowEqualRecord(a: object, b: object): boolean {
  const keysA = Object.keys(a);
  if (keysA.length !== Object.keys(b).length) return false;
  return keysA.every(
    (k) => (a as Record<string, unknown>)[k] === (b as Record<string, unknown>)[k],
  );
}

/**
 * Make `draft` equal `next`, touching only positions that differ. Mutates in
 * place — for an immer draft, though works on any array. Order follows
 * `next`: a reordered list rewrites the moved positions, no worse than the
 * wholesale replace it takes over from.
 */
export function syncListInPlace<T extends object>(draft: T[], next: readonly T[]): void {
  for (let i = 0; i < next.length; i++) {
    const current = draft[i];
    if (current === undefined || !shallowEqualRecord(current, next[i])) {
      draft[i] = next[i];
    }
  }
  if (draft.length > next.length) draft.splice(next.length);
}

/**
 * True when `next` shallow-differs from `current` at any position — the
 * pre-producer gate that lets a no-op scan skip the immer draft entirely.
 * Runs against plain store state, so every read is a direct property access
 * and never a proxy trap.
 */
export function listNeedsUpdate<T extends object>(
  current: readonly T[],
  next: readonly T[],
): boolean {
  if (current.length !== next.length) return true;
  for (let i = 0; i < next.length; i++) {
    if (!shallowEqualRecord(current[i], next[i])) return true;
  }
  return false;
}
