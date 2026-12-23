import { describe, it, expect } from 'vitest';
import {
  MAX_TAGS,
  MAX_TAG_LEN,
  normalizeTag,
  normalizeTags,
  parseTags,
  sessionHasTag,
  sessionTags,
} from './sessionTags';

/**
 * The two normalisers are hand-duplicated across the language boundary, so the only thing
 * keeping them honest is that both suites assert the same answers.
 */
describe('normalizeTag', () => {
  it('lowercases, trims, and collapses separators', () => {
    expect(normalizeTag('  Auth Refactor ')).toBe('auth-refactor');
    expect(normalizeTag('a,,b')).toBe('a-b');
  });

  it('returns null when nothing usable is left', () => {
    expect(normalizeTag('---')).toBeNull();
    expect(normalizeTag('')).toBeNull();
    expect(normalizeTag('   ')).toBeNull();
  });

  // A comma surviving normalisation would break the column's encoding: the
  // backend matches membership with `,tag,`, so an embedded comma makes one
  // tag look like two.
  it('never lets a comma through', () => {
    expect(normalizeTag('a,b')).not.toContain(',');
  });

  it('truncates by character, not UTF-16 unit', () => {
    const tag = normalizeTag('🐕'.repeat(MAX_TAG_LEN * 2));
    expect([...(tag ?? '')]).toHaveLength(MAX_TAG_LEN);
  });
});

describe('normalizeTags', () => {
  it('drops duplicates that differ only in spelling', () => {
    expect(normalizeTags(['a', 'A', 'a '])).toEqual(['a']);
  });

  it('caps the count', () => {
    const many = Array.from({ length: MAX_TAGS + 5 }, (_, i) => `t${i}`);
    expect(normalizeTags(many)).toHaveLength(MAX_TAGS);
  });

  it('keeps the caller’s order', () => {
    expect(normalizeTags(['zeta', 'alpha'])).toEqual(['zeta', 'alpha']);
  });
});

describe('parseTags', () => {
  it('reads the stored column back', () => {
    expect(parseTags('auth-refactor,wip')).toEqual(['auth-refactor', 'wip']);
  });

  it('treats null and empty as untagged', () => {
    expect(parseTags(null)).toEqual([]);
    expect(parseTags('')).toEqual([]);
    expect(parseTags(undefined)).toEqual([]);
  });
});

describe('sessionHasTag', () => {
  it('matches in either spelling', () => {
    const session = { tags: 'auth-refactor,wip' };
    expect(sessionHasTag(session, 'Auth Refactor')).toBe(true);
    expect(sessionTags(session)).toEqual(['auth-refactor', 'wip']);
  });

  it('does not match a prefix of another tag', () => {
    expect(sessionHasTag({ tags: 'auth-refactor' }, 'auth')).toBe(false);
  });

  it('is false for an untagged session and an unusable needle', () => {
    expect(sessionHasTag({ tags: null }, 'auth')).toBe(false);
    expect(sessionHasTag({ tags: 'auth' }, '  ')).toBe(false);
  });
});
