/**
 * `Session.tags` crosses the wire as one comma-joined string, not an array:
 * `syncListInPlace` reconciles session rows with a *shallow* field compare,
 * and a collection field gets a fresh identity on every backend scan, marking
 * every row changed forever. This module is the only place that splits it.
 *
 * A drift shows up as the chip editor displaying something the database did not store.
 */

import type { Session } from '../types';

/** Longest a single tag may be, in characters. Mirrors `MAX_TAG_LEN`. */
export const MAX_TAG_LEN = 32;

/** Most tags one session may carry. Mirrors `MAX_TAGS`. */
export const MAX_TAGS = 12;

/**
 * One tag in canonical form, or `null` when nothing usable is left.
 *
 * Lowercased and trimmed, with whitespace and commas collapsed to `-` —
 * commas because they are the column's separator, whitespace so that "auth
 * refactor" and "auth-refactor" are one tag rather than two.
 *
 * Counts characters, not UTF-16 units, so a tag typed in an astral script
 * truncates on a character boundary instead of splitting a surrogate pair.
 */
export function normalizeTag(raw: string): string | null {
  const chars = [...raw.trim().toLowerCase()];
  let out = '';
  let outLength = 0;
  let lastWasDash = false;
  for (const ch of chars) {
    const mapped = /\s|,/.test(ch) ? '-' : ch;
    if (mapped === '-') {
      if (lastWasDash || outLength === 0) continue;
      lastWasDash = true;
    } else {
      lastWasDash = false;
    }
    if (outLength >= MAX_TAG_LEN) break;
    out += mapped;
    outLength += 1;
  }
  while (out.endsWith('-')) out = out.slice(0, -1);
  return out === '' ? null : out;
}

/**
 * Normalize a list, dropping empties and duplicates, capped at `MAX_TAGS`.
 * Order is the caller's — re-sorting the chips under the user looks like a bug.
 */
export function normalizeTags(raw: readonly string[]): string[] {
  const out: string[] = [];
  for (const candidate of raw) {
    const tag = normalizeTag(candidate);
    if (tag === null || out.includes(tag)) continue;
    out.push(tag);
    if (out.length === MAX_TAGS) break;
  }
  return out;
}

/** Split a stored column value into its tags. `null` and `''` both mean none. */
export function parseTags(stored: string | null | undefined): string[] {
  if (!stored) return [];
  return normalizeTags(stored.split(','));
}

/** A session's tags. The one reader of the `tags` field. */
export function sessionTags(session: Pick<Session, 'tags'>): string[] {
  return parseTags(session.tags);
}

/** True when `session` carries `tag`, in either's spelling. */
export function sessionHasTag(session: Pick<Session, 'tags'>, tag: string): boolean {
  const needle = normalizeTag(tag);
  return needle !== null && sessionTags(session).includes(needle);
}
