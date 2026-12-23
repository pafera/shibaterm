import { isDraft } from 'immer';

/**
 * O(1) lookup by row id over the domain store's arrays, replacing `find`
 * call sites the monitor tick's per-few-seconds writes turned into a
 * recurring per-render cost.
 *
 * Indexed by array identity, not stored beside the array — a changed array
 * (immer) is a new identity and misses the cache; `syncListInPlace` keeps
 * identity when a scan changed nothing, the common case and a hit.
 */
const indices = new WeakMap<object, ReadonlyMap<number, unknown>>();

/**
 * Index `list` by `id`, reusing the index built for this exact array. O(n)
 * on the first call after the array identity moves, free after.
 *
 * Throws on an immer draft — a draft keeps one identity across a producer's
 * mutations, so a cached index would answer stale. Store mutators already
 * hold the draft row they're about to write and should use `find` on it.
 */
export function indexById<T extends { id: number }>(list: readonly T[]): ReadonlyMap<number, T> {
  const cached = indices.get(list);
  // A hit implies `list` is not a draft — nothing below ever caches one.
  if (cached) return cached as ReadonlyMap<number, T>;
  if (isDraft(list)) {
    throw new Error('indexById: pass the finalized array, not an immer draft');
  }
  const index = new Map<number, T>();
  for (const row of list) {
    // First wins, matching the find calls this replaces — a pure refactor
    // even if a duplicate id ever occurs.
    if (!index.has(row.id)) index.set(row.id, row);
  }
  indices.set(list, index);
  return index;
}
