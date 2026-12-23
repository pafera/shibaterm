import { describe, it, expect } from 'vitest';
import { fuzzyScore } from './fuzzyScore';

describe('fuzzyScore — empty query', () => {
  it('returns 0 for any candidate', () => {
    expect(fuzzyScore('', 'anything')).toBe(0);
    expect(fuzzyScore('', '')).toBe(0);
  });
});

describe('fuzzyScore — exact / substring', () => {
  it('scores exact match high', () => {
    expect(fuzzyScore('foo', 'foo')).not.toBeNull();
  });

  it('scores prefix higher than mid-string substring', () => {
    const prefix = fuzzyScore('foo', 'foobar')!;
    const mid = fuzzyScore('foo', 'barfoo')!;
    expect(prefix).toBeGreaterThan(mid);
  });

  it('returns null when no subsequence match exists', () => {
    expect(fuzzyScore('xyz', 'abcdef')).toBeNull();
    expect(fuzzyScore('zzz', '')).toBeNull();
  });
});

describe('fuzzyScore — subsequence', () => {
  it('matches non-contiguous subsequence', () => {
    const score = fuzzyScore('ab', 'a-zb');
    expect(score).not.toBeNull();
  });

  it('rewards consecutive matches over gappy ones', () => {
    const tight = fuzzyScore('ab', 'ab')!;
    const loose = fuzzyScore('ab', 'axb')!;
    expect(tight).toBeGreaterThan(loose);
  });
});

describe('fuzzyScore — word boundary boost', () => {
  it('scores word-boundary match higher than mid-word match', () => {
    const boundary = fuzzyScore('ns', 'new-session')!;
    const midword = fuzzyScore('ns', 'ensxxx')!;
    expect(boundary).toBeGreaterThan(midword);
  });

  it('treats slash as boundary (path segments)', () => {
    const segMatch = fuzzyScore('u', '/Users/alice')!;
    const inWord = fuzzyScore('u', 'buckaroo')!;
    expect(segMatch).toBeGreaterThan(inWord);
  });

  it('treats camelCase transitions as boundaries', () => {
    const camel = fuzzyScore('nb', 'newBranch')!;
    const flat = fuzzyScore('nb', 'anbnxxx')!;
    expect(camel).toBeGreaterThan(flat);
  });
});

describe('fuzzyScore — keywords', () => {
  it('uses the best-scoring source (label vs keyword)', () => {
    const labelOnly = fuzzyScore('xyz', 'no match here')!;
    expect(labelOnly).toBeNull();
    const withKw = fuzzyScore('xyz', 'no match here', ['xyz exact']);
    expect(withKw).not.toBeNull();
  });

  it('returns the higher of label-score and keyword-score', () => {
    const labelScore = fuzzyScore('foo', 'foo')!;
    const both = fuzzyScore('foo', 'foo', ['bar'])!;
    expect(both).toBe(labelScore); // keyword shouldn't *lower* a strong label match
  });
});

describe('fuzzyScore — ordering stability for ranking', () => {
  it('ranks tighter cluster above scattered match', () => {
    const a = fuzzyScore('setting', 'Open Settings')!;
    const b = fuzzyScore('setting', 'Set The Things')!;
    expect(a).toBeGreaterThan(b);
  });

  it('ranks prefix above buried match for same query', () => {
    const prefix = fuzzyScore('new', 'new session')!;
    const buried = fuzzyScore('new', 'renew the session')!;
    expect(prefix).toBeGreaterThan(buried);
  });
});

describe('fuzzyScore — case insensitivity', () => {
  it('matches regardless of case', () => {
    const a = fuzzyScore('FOO', 'foo')!;
    const b = fuzzyScore('foo', 'FOO')!;
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
  });
});
